import { addDays, currentMonth, todayCaracas } from "../../domain/dates";
import type { Currency } from "../../domain/money";
import { occurrencesBetween } from "../../domain/recurrence";
import type { RecurringMonth } from "../../domain/recurring-summary";
import type { AppDeps } from "../deps";
import { monthlySummary, type MonthlySummaryResult } from "../expenses/monthly-summary";
import type { OccurrenceWithTemplate, RecurringRecord } from "../ports";
import { listRecurring } from "./recurring";

/** Days ahead shown as "Próximos pagos" (PLAN 9.2.8). */
export const UPCOMING_DAYS = 7;

export interface UpcomingPayment {
  recurringId: number;
  dueDate: string;
  description: string;
  currency: Currency;
  amountCents: number | null;
}

export interface RecurringOverview {
  today: string;
  templates: (RecurringRecord & { next: string | null })[];
  /** Generated and not resolved, due up to `UPCOMING_DAYS` ahead: they can be paid. */
  pending: OccurrenceWithTemplate[];
  /** Dates in the next `UPCOMING_DAYS` days not generated yet (they cannot be paid yet). */
  upcoming: UpcomingPayment[];
  month: RecurringMonth | null;
  projection: MonthlySummaryResult["projection"];
}

/** Everything the web needs about recurring expenses, for one user. */
export async function recurringOverview(
  deps: Pick<AppDeps, "recurring" | "expenses" | "budgets" | "rates" | "marketRates" | "now">,
  userId: number,
): Promise<RecurringOverview> {
  const now = deps.now();
  const today = todayCaracas(now);
  const until = addDays(today, UPCOMING_DAYS);
  const [list, pending, ahead, summary] = await Promise.all([
    listRecurring(deps, userId),
    deps.recurring.pendingOccurrences(userId, until),
    // Also paid or skipped ahead of time: those are not "upcoming" any more.
    deps.recurring.occurrencesBetween(userId, addDays(today, 1), until),
    monthlySummary(deps, userId, currentMonth(now)),
  ]);
  const stored = new Set(ahead.map((o) => `${String(o.recurringId)}:${o.dueDate}`));
  const upcoming: UpcomingPayment[] = [];
  for (const { recurring: t } of list) {
    for (const dueDate of occurrencesBetween(t, addDays(today, 1), until)) {
      if (stored.has(`${String(t.id)}:${dueDate}`)) continue;
      upcoming.push({
        recurringId: t.id,
        dueDate,
        description: t.description,
        currency: t.currency,
        amountCents: t.amountCents,
      });
    }
  }
  upcoming.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return {
    today,
    templates: list.map((x) => ({ ...x.recurring, next: x.next })),
    pending,
    upcoming,
    month: summary.recurring,
    projection: summary.projection,
  };
}
