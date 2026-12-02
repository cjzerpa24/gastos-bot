import type { Api } from "grammy";
import { cleanup, monthlyReports, rateReminderTargets } from "./app/scheduled/jobs";
import type { AppDeps } from "./app/deps";
import { summaryMessage } from "./bot/format-expenses";
import { log } from "./log";

export const CRON_MONTHLY = "0 12 1 * *";
export const CRON_DAILY = "0 13 * * *";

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

/** Runs the job that matches the cron expression (crons are in UTC; see wrangler.jsonc). */
export async function runScheduled(cron: string, deps: AppDeps, api: Api): Promise<void> {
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
    const cleaned = await cleanup(deps);
    const targets = await rateReminderTargets(deps);
    let sent = 0;
    for (const tg of targets) if (await safeSend(api, tg, reminderText)) sent++;
    log.info("daily_job", { ...cleaned, reminders: sent });
    return;
  }
  log.warn("unknown_cron", { cron });
}
