import type { Api } from "grammy";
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
import { summaryMessage } from "./bot/format-expenses";
import { addMonths, currentMonth, formatDate } from "./domain/dates";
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
  monthlyReports: "monthly_reports",
  reminder: "rate_reminder",
  cleanup: "cleanup",
} as const;

async function safeSend(api: Api, chatId: number, text: string): Promise<boolean> {
  try {
    await api.sendMessage(chatId, text);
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
      reminderJob(ctx),
      cleanupJob(ctx),
    ];
  }
  if (cron === CRON_MARKET) {
    return [
      ratesJob(JOB.ratesPm, ctx),
      backfillJob(JOB.backfillPm, ctx),
      monthlyReportsJob(ctx, true),
      cleanupJob(ctx, true),
    ];
  }
  if (cron === CRON_MONTHLY) return [monthlyReportsJob(ctx)];
  return null;
}

export interface ScheduledOptions {
  market?: MarketRateSource | null;
  adminTelegramId?: number | null;
  rateSuspiciousPct?: number;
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
  });
  if (!jobs) {
    log.warn("unknown_cron", { cron });
    return;
  }
  const results = await dispatch(deps, jobs, notify);
  log.info("scheduled_run", { cron, results });
}
