import { marketSnapshot } from "../rates/market-rates";
import { addMonths, currentMonth, todayCaracas } from "../../domain/dates";
import type { AppDeps } from "../deps";
import { monthlySummary, type MonthlySummaryResult } from "../expenses/monthly-summary";

export const ATTEMPTS_RETENTION_MS = 7 * 86_400_000;

/** Previous month's summary for every user with an active session (cron day 1). */
export async function monthlyReports(
  deps: Pick<AppDeps, "sessions" | "expenses" | "budgets" | "now">,
): Promise<{ telegramUserId: number; report: MonthlySummaryResult }[]> {
  const now = deps.now();
  const month = addMonths(currentMonth(now), -1);
  const active = await deps.sessions.listActive(now);
  const out = [];
  for (const a of active) {
    out.push({
      telegramUserId: a.telegramUserId,
      report: await monthlySummary(deps, a.userId, month),
    });
  }
  return out;
}

/** Daily cleanup of expired sessions, old auth attempts and expired flows. */
export async function cleanup(
  deps: Pick<
    AppDeps,
    | "sessions"
    | "webSessions"
    | "passwordResets"
    | "webLoginLinks"
    | "attempts"
    | "conversations"
    | "now"
  >,
) {
  const now = deps.now();
  return {
    sessions: await deps.sessions.deleteExpired(now),
    webSessions: await deps.webSessions.deleteExpired(now),
    passwordResets: await deps.passwordResets.deleteExpired(now),
    webLoginLinks: await deps.webLoginLinks.deleteExpired(now),
    attempts: await deps.attempts.deleteOlderThan(new Date(now.getTime() - ATTEMPTS_RETENTION_MS)),
    conversations: await deps.conversations.deleteExpired(now),
  };
}

/** Telegram ids of active users with the reminder on and no rate for today (Caracas). */
export async function rateReminderTargets(
  deps: Pick<AppDeps, "sessions" | "users" | "rates" | "now"> &
    Partial<Pick<AppDeps, "marketRates">>,
): Promise<number[]> {
  const now = deps.now();
  const today = todayCaracas(now);
  // With the BCV rate in force today, expenses already get a rate: no need to ask for one.
  if (deps.marketRates && (await marketSnapshot(deps.marketRates, today)).bcvUsd) return [];
  const targets: number[] = [];
  for (const a of await deps.sessions.listActive(now)) {
    const user = await deps.users.findById(a.userId);
    if (!user?.rateReminder) continue;
    if (await deps.rates.get(a.userId, today)) continue;
    targets.push(a.telegramUserId);
  }
  return targets;
}

export async function setRateReminder(
  deps: Pick<AppDeps, "users">,
  userId: number,
  enabled: boolean,
): Promise<void> {
  await deps.users.setRateReminder(userId, enabled);
}
