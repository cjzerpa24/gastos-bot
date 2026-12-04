/**
 * Recurring expenses in a month's summary, and the projection (PLAN 9.2.7). Pure.
 * "Pending" also counts the dates still ahead this month that the cron has not generated yet.
 * Skipped occurrences are counted but add nothing to the amounts.
 */
import type { Currency } from "./money";
import { usdFromVes } from "./money";
import { occurrencesBetween, type RecurrenceRule } from "./recurrence";

export interface TemplateLike extends RecurrenceRule {
  id: number;
  currency: Currency;
  /** null = variable amount. */
  amountCents: number | null;
}

export interface OccurrenceLike {
  recurringId: number;
  dueDate: string;
  status: "pending" | "paid" | "skipped";
  expenseId: number | null;
  /** The template's amount and currency (from a join; the template may be gone). */
  amountCents: number | null;
  currency: Currency;
}

export interface ExpenseLike {
  id: number;
  status: string;
  amountUsdCents: number | null;
}

export interface RecurringMonth {
  count: number;
  paid: number;
  pending: number;
  skipped: number;
  /** USD of what was paid plus what is still to pay. */
  totalUsdCents: number;
  /** USD still to pay this month. */
  toPayUsdCents: number;
  /** Some amount is an estimate: a variable amount (last payment) or Bs. without a rate. */
  approx: boolean;
}

export interface RecurringMonthInput {
  range: { start: string; end: string };
  today: string;
  /** Active and paused templates (paused ones add no upcoming dates). */
  templates: readonly TemplateLike[];
  /** Stored occurrences due in the range. */
  occurrences: readonly OccurrenceLike[];
  /** The month's expenses (to use the real amount of paid occurrences). */
  expenses: readonly ExpenseLike[];
  /** Last paid amount per template, in its currency (for variable amounts). */
  lastPaid: ReadonlyMap<number, number>;
  /** Today's rate, to estimate Bs. amounts still to pay; null if unknown. */
  rateMilli: number | null;
}

/** null when the month has no recurring occurrences at all. */
export function recurringMonth(input: RecurringMonthInput): RecurringMonth | null {
  const { range, today } = input;
  const items: OccurrenceLike[] = input.occurrences.filter(
    (o) => o.dueDate >= range.start && o.dueDate <= range.end,
  );
  const stored = new Set(items.map((o) => `${String(o.recurringId)}:${o.dueDate}`));
  const from = today > range.start ? today : range.start;
  if (from <= range.end) {
    for (const t of input.templates) {
      for (const date of occurrencesBetween(t, from, range.end)) {
        if (stored.has(`${String(t.id)}:${date}`)) continue;
        items.push({
          recurringId: t.id,
          dueDate: date,
          status: "pending",
          expenseId: null,
          amountCents: t.amountCents,
          currency: t.currency,
        });
      }
    }
  }
  if (items.length === 0) return null;

  const expenses = new Map(input.expenses.map((e) => [e.id, e]));
  let approx = false;
  /** Expected USD of an unpaid (or not found) occurrence. */
  const expected = (o: OccurrenceLike): number => {
    let cents = o.amountCents;
    if (cents === null) {
      cents = input.lastPaid.get(o.recurringId) ?? null;
      approx = true;
      if (cents === null) return 0;
    }
    if (o.currency === "USD") return cents;
    if (input.rateMilli === null) {
      approx = true;
      return 0;
    }
    approx = true; // a future rate is an estimate
    return usdFromVes(cents, input.rateMilli);
  };

  const out: RecurringMonth = {
    count: items.length,
    paid: 0,
    pending: 0,
    skipped: 0,
    totalUsdCents: 0,
    toPayUsdCents: 0,
    approx: false,
  };
  for (const o of items) {
    if (o.status === "skipped") {
      out.skipped++;
    } else if (o.status === "paid") {
      out.paid++;
      const e = o.expenseId === null ? undefined : expenses.get(o.expenseId);
      if (e && e.status !== "Anulado") out.totalUsdCents += e.amountUsdCents ?? 0;
      else if (!e) out.totalUsdCents += expected(o); // paid in another month
    } else {
      out.pending++;
      const usd = expected(o);
      out.totalUsdCents += usd;
      out.toPayUsdCents += usd;
    }
  }
  out.approx = approx;
  return out;
}
