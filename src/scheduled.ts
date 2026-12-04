import type { Api } from "grammy";
import { cleanup, monthlyReports, rateReminderTargets } from "./app/scheduled/jobs";
import type { AppDeps } from "./app/deps";
import { refreshMarketRates, type MarketRateSource } from "./app/rates/market-rates";
import { dispatch, type AdminNotifier, type Job } from "./app/scheduled/dispatcher";
import { summaryMessage } from "./bot/format-expenses";
import { addMonths, currentMonth } from "./domain/dates";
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

interface Ctx {
  deps: AppDeps;
  api: Api;
  market: MarketRateSource | null;
}

/** Fetches and stores the market rates. Throws on a provider failure (recorded as `error`). */
function ratesJob(name: string, { deps, market }: Ctx): Job {
  return {
    name,
    alertAfter: 2, // MontosVE failing in two runs in a row
    alertFamily: [JOB.ratesAm, JOB.ratesPm],
    run: async () => {
      if (!market) return { detail: "no_api_key" };
      return { detail: `saved=${String(await refreshMarketRates(deps.marketRates, market))}` };
    },
  };
}

function monthlyReportsJob({ deps, api }: Ctx, retryOnly = false): Job {
  return {
    name: JOB.monthlyReports,
    runKey: addMonths(currentMonth(deps.now()), -1),
    retryOnly,
    run: async () => {
      const reports = await monthlyReports(deps);
      let sent = 0;
      for (const r of reports) {
        if (await safeSend(api, r.telegramUserId, summaryMessage(r.report))) sent++;
      }
      return { detail: `users=${String(reports.length)} sent=${String(sent)}` };
    },
  };
}

function reminderJob({ deps, api }: Ctx): Job {
  return {
    name: JOB.reminder,
    run: async () => {
      let sent = 0;
      for (const tg of await rateReminderTargets(deps))
        if (await safeSend(api, tg, reminderText)) sent++;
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
export function jobsFor(cron: string, ctx: Ctx): Job[] | null {
  if (cron === CRON_DAILY) {
    // Rates first: no reminder when the BCV rate is in.
    return [
      ratesJob(JOB.ratesAm, ctx),
      monthlyReportsJob(ctx, true),
      reminderJob(ctx),
      cleanupJob(ctx),
    ];
  }
  if (cron === CRON_MARKET) {
    return [ratesJob(JOB.ratesPm, ctx), monthlyReportsJob(ctx, true), cleanupJob(ctx, true)];
  }
  if (cron === CRON_MONTHLY) return [monthlyReportsJob(ctx)];
  return null;
}

export async function runScheduled(
  cron: string,
  deps: AppDeps,
  api: Api,
  market: MarketRateSource | null = null,
  adminTelegramId: number | null = null,
): Promise<void> {
  const jobs = jobsFor(cron, { deps, api, market });
  if (!jobs) {
    log.warn("unknown_cron", { cron });
    return;
  }
  const notify: AdminNotifier | null = adminTelegramId
    ? async (text) => {
        await api.sendMessage(adminTelegramId, text);
      }
    : null;
  const results = await dispatch(deps, jobs, notify);
  log.info("scheduled_run", { cron, results });
}
