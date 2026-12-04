import { MARKET_LOOKBACK_DAYS } from "../rates/market-rates";
import {
  addDays,
  addMonths,
  currentMonth,
  monthRange,
  todayCaracas,
  type Month,
} from "../../domain/dates";
import type { AppDeps } from "../deps";
import { buildMonthlySummary, type MonthlySummaryResult } from "../expenses/monthly-summary";
import { recurringMonth } from "../../domain/recurring-summary";

export const ATTEMPTS_RETENTION_MS = 7 * 86_400_000;

/** Most messages a cron job sends per invocation (each one is a subrequest; the cap is 50). */
export const MAX_SENDS_PER_JOB = 40;

export const MONTHLY_REPORT_JOB = "monthly_report";

export interface MonthlyReportBatch {
  month: Month;
  reports: { telegramUserId: number; report: MonthlySummaryResult }[];
  /** More users are still waiting for this month's report. */
  more: boolean;
}

/**
 * The previous month's summary for up to `limit` active users that have not received it yet.
 * Fixed number of queries whatever the number of users (PLAN 8.3.1). Each user is marked
 * before sending, so a rerun never sends a report twice.
 */
export async function monthlyReportBatch(
  deps: Pick<AppDeps, "scheduledReads" | "jobRuns" | "now">,
  limit: number = MAX_SENDS_PER_JOB,
): Promise<MonthlyReportBatch> {
  const now = deps.now();
  const month = addMonths(currentMonth(now), -1);
  if (limit <= 0) return { month, reports: [], more: true };
  const pending = await deps.scheduledReads.pendingMonthlyReports(month, now, limit + 1);
  const batch = pending.slice(0, limit);
  const more = pending.length > limit;
  if (batch.length === 0) return { month, reports: [], more };

  const claimed = new Set(
    await deps.jobRuns.markMany(
      MONTHLY_REPORT_JOB,
      batch.map((u) => `${month}:${String(u.userId)}`),
      now,
    ),
  );
  const mine = batch.filter((u) => claimed.has(`${month}:${String(u.userId)}`));
  const ids = mine.map((u) => u.userId);
  const prev = monthRange(addMonths(month, -1));
  const cur = monthRange(month);
  const [rows, budgets, occurrences] = await Promise.all([
    deps.scheduledReads.expensesForUsers(ids, prev.start, cur.end),
    deps.scheduledReads.budgetsForUsers(ids),
    deps.scheduledReads.recurringOccurrencesForUsers(ids, cur.start, cur.end),
  ]);
  const today = todayCaracas(now);
  const reports = mine.map((u) => {
    const own = rows.filter((r) => r.userId === u.userId);
    const monthRows = own.filter((r) => r.spentOn >= cur.start);
    // A closed month: only what was stored counts (no dates ahead, no estimates of the future).
    const recurring = recurringMonth({
      range: cur,
      today,
      templates: [],
      occurrences: occurrences.filter((o) => o.userId === u.userId),
      expenses: monthRows,
      lastPaid: new Map(),
      rateMilli: null,
    });
    return {
      telegramUserId: u.telegramUserId,
      report: buildMonthlySummary(
        month,
        monthRows,
        own.filter((r) => r.spentOn < cur.start),
        budgets.filter((b) => b.userId === u.userId),
        recurring,
      ),
    };
  });
  return { month, reports, more };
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
    | "usage"
    | "now"
  >,
) {
  const now = deps.now();
  return {
    usageCounters: await deps.usage.deleteBefore(addDays(todayCaracas(now), -7)),
    sessions: await deps.sessions.deleteExpired(now),
    webSessions: await deps.webSessions.deleteExpired(now),
    passwordResets: await deps.passwordResets.deleteExpired(now),
    webLoginLinks: await deps.webLoginLinks.deleteExpired(now),
    attempts: await deps.attempts.deleteOlderThan(new Date(now.getTime() - ATTEMPTS_RETENTION_MS)),
    conversations: await deps.conversations.deleteExpired(now),
  };
}

/**
 * Telegram ids of active users with the reminder on and no rate for today (Caracas), at most
 * `limit`. Two queries whatever the number of users (PLAN 8.3.3).
 */
export async function rateReminderTargets(
  deps: Pick<AppDeps, "scheduledReads" | "marketRates" | "now">,
  limit: number = MAX_SENDS_PER_JOB,
): Promise<number[]> {
  const now = deps.now();
  const today = todayCaracas(now);
  // With the BCV rate in force today, expenses already get a rate: no need to ask for one.
  const bcv = await deps.marketRates.latestBetween(
    "bcv",
    "USD/VES",
    addDays(today, -MARKET_LOOKBACK_DAYS),
    today,
  );
  if (bcv || limit <= 0) return [];
  return deps.scheduledReads.reminderTargets(today, now, limit);
}

export async function setRateReminder(
  deps: Pick<AppDeps, "users">,
  userId: number,
  enabled: boolean,
): Promise<void> {
  await deps.users.setRateReminder(userId, enabled);
}
