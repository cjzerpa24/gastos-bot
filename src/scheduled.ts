import type { Api } from "grammy";
import { cleanup, monthlyReports, rateReminderTargets } from "./app/scheduled/jobs";
import type { AppDeps } from "./app/deps";
import { refreshMarketRates, type MarketRateSource } from "./app/rates/market-rates";
import { summaryMessage } from "./bot/format-expenses";
import { log } from "./log";

export const CRON_MONTHLY = "0 12 1 * *";
export const CRON_DAILY = "0 13 * * *";
/** 21:30 UTC = 17:30 Caracas, after the BCV publishes the next business day's rate. */
export const CRON_MARKET = "30 21 * * *";

export const reminderText =
  "💱 ¿Tasa de hoy? Envíala con /tasa 305,50\n(Desactiva este aviso con /recordatorio off)";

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

/** Fetches and stores the market rates. Never throws: a provider outage must not stop the job. */
async function refreshMarket(deps: AppDeps, source: MarketRateSource | null): Promise<void> {
  if (!source) {
    log.info("market_rates_skipped", { reason: "no_api_key" });
    return;
  }
  try {
    log.info("market_rates_refreshed", {
      saved: await refreshMarketRates(deps.marketRates, source),
    });
  } catch (e) {
    log.warn("market_rates_failed", { error: e });
  }
}

/** Runs the job that matches the cron expression (crons are in UTC; see wrangler.jsonc). */
export async function runScheduled(
  cron: string,
  deps: AppDeps,
  api: Api,
  market: MarketRateSource | null = null,
): Promise<void> {
  if (cron === CRON_MARKET) {
    await refreshMarket(deps, market);
    return;
  }
  if (cron === CRON_MONTHLY) {
    const reports = await monthlyReports(deps);
    let sent = 0;
    for (const r of reports) {
      if (await safeSend(api, r.telegramUserId, summaryMessage(r.report))) sent++;
    }
    log.info("monthly_reports", { users: reports.length, sent });
    return;
  }
  if (cron === CRON_DAILY) {
    await refreshMarket(deps, market); // before the reminders: no reminder if the BCV rate is in
    const cleaned = await cleanup(deps);
    const targets = await rateReminderTargets(deps);
    let sent = 0;
    for (const tg of targets) if (await safeSend(api, tg, reminderText)) sent++;
    log.info("daily_job", { ...cleaned, reminders: sent });
    return;
  }
  log.warn("unknown_cron", { cron });
}
