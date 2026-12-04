import type { Api, InlineKeyboard } from "grammy";
import {
  cleanup,
  MAX_SENDS_PER_JOB,
  monthlyReportBatch,
  rateReminderTargets,
} from "./app/scheduled/jobs";
import type { AppDeps } from "./app/deps";
import { refreshMarketRates, type MarketRateSource } from "./app/rates/market-rates";
import { backfillMissingRates } from "./app/rates/backfill";
import { alertAdmin, dispatch, type AdminNotifier, type Job } from "./app/scheduled/dispatcher";
import { expenseConfirmation, summaryMessage } from "./bot/format-expenses";
import { confirmationKeyboard } from "./bot/keyboards";
import { autoFailedText, occurrenceKeyboard, occurrenceNotice } from "./bot/recurring-format";
import {
  AUTO_PAY_BATCH,
  claimNotices,
  generateOccurrences,
  payDueAuto,
} from "./app/recurring/cron";
import { addMonths, currentMonth, formatDate, todayCaracas } from "./domain/dates";
import { DEFAULT_RATE_SUSPICIOUS_PCT } from "./domain/market-rates";
import { formatRate } from "./domain/money";
import { log } from "./log";

export const CRON_MONTHLY = "0 12 1 * *";
export const CRON_DAILY = "0 13 * * *";
/** 21:30 UTC = 17:30 Caracas, after the BCV publishes the next business day's rate. */
export const CRON_MARKET = "30 21 * * *";

export const reminderText =
  "💱 ¿Tasa de hoy? Envíala con /tasa 305,50\n(Desactiva este aviso con /recordatorio off)";

export const JOB = {
  ratesAm: "rates.am",
  ratesPm: "rates.pm",
  backfillAm: "backfill.am",
  backfillPm: "backfill.pm",
  recurring: "recurring",
  monthlyReports: "monthly_reports",
  reminder: "rate_reminder",
  cleanup: "cleanup",
} as const;

async function safeSend(
  api: Api,
  chatId: number,
  text: string,
  keyboard?: InlineKeyboard,
): Promise<boolean> {
  try {
    await api.sendMessage(chatId, text, keyboard ? { reply_markup: keyboard } : {});
    return true;
  } catch (e) {
    // e.g. the user blocked the bot; never stop the batch for one user.
    log.warn("scheduled_send_failed", { error: e });
    return false;
  }
}

/**
 * Telegram messages one invocation may send, across all its jobs. Each one is a subrequest
 * (cap: 50), leaving room for the MontosVE fetch and the admin alerts.
 */
export const SENDS_PER_INVOCATION = 44;

interface Ctx {
  deps: AppDeps;
  api: Api;
  market: MarketRateSource | null;
  /** Remaining messages for this invocation, shared by its jobs. */
  sends: { left: number };
  notify: AdminNotifier | null;
  rateSuspiciousPct: number;
  /** D1 statements prepared so far in this invocation (0 when not measured). */
  queriesUsed: () => number;
}

function sendLimit(ctx: Ctx): number {
  return Math.min(MAX_SENDS_PER_JOB, ctx.sends.left);
}

/** Fetches and stores the market rates. Throws on a provider failure (recorded as `error`). */
function ratesJob(name: string, ctx: Ctx): Job {
  const { deps, market } = ctx;
  return {
    name,
    alertAfter: 2, // MontosVE failing in two runs in a row
    alertFamily: [JOB.ratesAm, JOB.ratesPm],
    run: async () => {
      if (!market) return { detail: "no_api_key" };
      const r = await refreshMarketRates(deps.marketRates, market, ctx.rateSuspiciousPct);
      for (const d of r.discarded) {
        const q = d.quote;
        log.warn("market_rate_discarded", {
          market: q.market,
          pair: q.pair,
          rateDate: q.rateDate,
          rateMilli: q.rateMilli,
          previousMilli: d.previousMilli,
        });
      }
      if (r.discarded.length > 0) {
        const lines = r.discarded.map(
          (d) =>
            `• ${d.quote.market} ${d.quote.pair} del ${formatDate(d.quote.rateDate)}: ${formatRate(d.quote.rateMilli)} Bs (la anterior: ${formatRate(d.previousMilli)} Bs)`,
        );
        await alertAdmin(
          deps,
          ctx.notify,
          "rate_discarded",
          `⚠️ Gastos Bot: descarté ${r.discarded.length === 1 ? "una tasa sospechosa" : "tasas sospechosas"} (variación mayor al ${String(ctx.rateSuspiciousPct)} %):\n${lines.join("\n")}\nSi es correcta, cárgala con /tasa.`,
        );
      }
      return {
        detail: `saved=${String(r.saved)} discarded=${String(r.discarded.length)}`,
      };
    },
  };
}

/** Fills recent expenses saved without a rate, once the new rates are in (PLAN 8.4). */
function backfillJob(name: string, { deps }: Ctx): Job {
  return {
    name,
    run: async () => {
      const r = await backfillMissingRates(deps);
      return { detail: `candidates=${String(r.candidates)} filled=${String(r.filled)}` };
    },
  };
}

/**
 * Recurring expenses (PLAN 9.2.4): generate occurrences, pay the `auto` ones that are due,
 * then send notices and 3-day follow-ups. What does not fit in this run is left open
 * (`done: false`) for the next one.
 */
/** Below the free plan's 50 per invocation, with room for retries of the admin alert. */
const QUERY_BUDGET = 45;
/** Measured: one automatic payment prepares 11 statements; 14 leaves room for a budget alert. */
const QUERIES_PER_AUTO_PAY = 14;
/** What the recurring job needs besides payments: notices (2) and the job_runs finish (1). */
const RECURRING_RESERVE = 3;

/** What the rate reminder needs when it runs after the recurring job (job_runs included). */
const REMINDER_QUERIES = 6;

/**
 * How many `auto` occurrences fit in what is left of this invocation's budget;
 * `after` = queries reserved for the jobs that run after this one.
 */
function autoPayLimit(ctx: Ctx, after: number): number {
  const free = QUERY_BUDGET - ctx.queriesUsed() - RECURRING_RESERVE - after;
  return Math.max(
    0,
    Math.min(AUTO_PAY_BATCH, ctx.sends.left, Math.floor(free / QUERIES_PER_AUTO_PAY)),
  );
}

function recurringJob(ctx: Ctx, retryOnly = false, after = 0): Job {
  const { deps, api } = ctx;
  return {
    name: JOB.recurring,
    retryOnly,
    run: async () => {
      const today = todayCaracas(deps.now());
      const gen = await generateOccurrences(deps);
      const auto = await payDueAuto(deps, autoPayLimit(ctx, after));
      ctx.sends.left -= auto.results.length;
      let sent = 0;
      for (const r of auto.results) {
        if (r.ok) {
          const e = r.paid.expense;
          const text = `🔁 Registré solo: ${r.paid.occurrence.template.description}\n${expenseConfirmation(e, r.paid.rate)}`;
          if (await safeSend(api, r.telegramUserId, text, confirmationKeyboard(e.number, false)))
            sent++;
        } else if (r.error.kind !== "resolved") {
          const text = autoFailedText(r.occurrence, r.error, today);
          if (await safeSend(api, r.telegramUserId, text, occurrenceKeyboard(r.occurrence))) sent++;
        }
      }
      const notices = await claimNotices(deps, sendLimit(ctx));
      ctx.sends.left -= notices.notices.length;
      for (const n of notices.notices) {
        const m = occurrenceNotice(n, today);
        if (await safeSend(api, n.telegramUserId, m.text, m.keyboard)) sent++;
      }
      return {
        detail: `templates=${String(gen.templates)} new=${String(gen.inserted)} auto=${String(auto.results.length)} notices=${String(notices.notices.length)} sent=${String(sent)}`,
        done: !gen.more && !auto.more && !notices.more,
      };
    },
  };
}

function monthlyReportsJob(ctx: Ctx, retryOnly = false): Job {
  const { deps, api } = ctx;
  return {
    name: JOB.monthlyReports,
    runKey: addMonths(currentMonth(deps.now()), -1),
    retryOnly,
    run: async () => {
      const batch = await monthlyReportBatch(deps, sendLimit(ctx));
      ctx.sends.left -= batch.reports.length;
      let sent = 0;
      for (const r of batch.reports) {
        if (await safeSend(api, r.telegramUserId, summaryMessage(r.report))) sent++;
      }
      return {
        detail: `batch=${String(batch.reports.length)} sent=${String(sent)}`,
        done: !batch.more,
      };
    },
  };
}

function reminderJob(ctx: Ctx): Job {
  const { deps, api } = ctx;
  return {
    name: JOB.reminder,
    run: async () => {
      const targets = await rateReminderTargets(deps, sendLimit(ctx));
      ctx.sends.left -= targets.length;
      let sent = 0;
      for (const tg of targets) if (await safeSend(api, tg, reminderText)) sent++;
      return { detail: `sent=${String(sent)}` };
    },
  };
}

function cleanupJob({ deps }: Ctx, retryOnly = false): Job {
  return {
    name: JOB.cleanup,
    retryOnly,
    run: async () => ({ detail: JSON.stringify(await cleanup(deps)) }),
  };
}

/** The jobs of each cron, in order (crons are in UTC; see wrangler.jsonc and PLAN 8.2.2). */
function jobsFor(cron: string, ctx: Ctx): Job[] | null {
  if (cron === CRON_DAILY) {
    // Rates first: no reminder when the BCV rate is in.
    return [
      ratesJob(JOB.ratesAm, ctx),
      backfillJob(JOB.backfillAm, ctx),
      monthlyReportsJob(ctx), // continues a month whose reports did not all go out on day 1
      // Before the reminder: due payments get the messages first. It sizes its
      // automatic payments with the queries left, keeping the reminder's share.
      recurringJob(ctx, false, REMINDER_QUERIES),
      reminderJob(ctx),
      // cleanup runs at 17:30 only: it keeps the 09:00 run under the D1 query budget.
    ];
  }
  if (cron === CRON_MARKET) {
    return [
      ratesJob(JOB.ratesPm, ctx),
      backfillJob(JOB.backfillPm, ctx),
      monthlyReportsJob(ctx, true),
      cleanupJob(ctx),
      recurringJob(ctx, true), // last: continues what the 09:00 run left, with the queries left
    ];
  }
  if (cron === CRON_MONTHLY) return [monthlyReportsJob(ctx)];
  return null;
}

export interface ScheduledOptions {
  market?: MarketRateSource | null;
  adminTelegramId?: number | null;
  rateSuspiciousPct?: number;
  /** Counts this invocation's D1 statements (see infra/d1/query-counter). */
  queriesUsed?: () => number;
}

export async function runScheduled(
  cron: string,
  deps: AppDeps,
  api: Api,
  opts: ScheduledOptions = {},
): Promise<void> {
  const adminId = opts.adminTelegramId ?? null;
  const notify: AdminNotifier | null = adminId
    ? async (text) => {
        await api.sendMessage(adminId, text);
      }
    : null;
  const jobs = jobsFor(cron, {
    deps,
    api,
    market: opts.market ?? null,
    sends: { left: SENDS_PER_INVOCATION },
    notify,
    rateSuspiciousPct: opts.rateSuspiciousPct ?? DEFAULT_RATE_SUSPICIOUS_PCT,
    queriesUsed: opts.queriesUsed ?? (() => 0),
  });
  if (!jobs) {
    log.warn("unknown_cron", { cron });
    return;
  }
  const results = await dispatch(deps, jobs, notify);
  log.info("scheduled_run", { cron, results });
}
