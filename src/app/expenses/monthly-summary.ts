import { addMonths, currentMonth, monthRange, todayCaracas, type Month } from "../../domain/dates";
import { percentChange, summarize, type MonthSummary } from "../../domain/summary";
import { budgetLines, type BudgetLine } from "../../domain/budget";
import {
  recurringMonth,
  type OccurrenceLike,
  type RecurringMonth,
} from "../../domain/recurring-summary";
import type {
  BudgetRecord,
  BudgetsRepo,
  ExpenseRecord,
  ExpensesRepo,
  MarketRatesRepo,
  RatesRepo,
  RecurringRepo,
} from "../ports";
import { resolveRate } from "../rates/resolve-rate";

export interface MonthlySummaryResult {
  month: Month;
  summary: MonthSummary;
  previousMonth: Month;
  /** % change of the USD total vs. the previous month (null if no data). */
  changePct: number | null;
  /** The month's budgets with their spending (empty without budgets or without the repo). */
  budgets: BudgetLine[];
  /** Recurring expenses of the month (PLAN 9.2.7); null when there are none. */
  recurring: RecurringMonth | null;
  /** Spent + still to pay, for the current month while something is still to pay. */
  projection: { spentUsdCents: number; toPayUsdCents: number; projectedUsdCents: number } | null;
}

interface RecurringDeps {
  recurring: RecurringRepo;
  rates: RatesRepo;
  marketRates?: MarketRatesRepo;
  now: () => Date;
}

export async function monthlySummary(
  deps: { expenses: ExpensesRepo; budgets?: BudgetsRepo } & Partial<RecurringDeps>,
  userId: number,
  month: Month,
): Promise<MonthlySummaryResult> {
  const previousMonth = addMonths(month, -1);
  const cur = monthRange(month);
  const prev = monthRange(previousMonth);
  const [rows, prevRows, budgets] = await Promise.all([
    deps.expenses.listBetween(userId, cur.start, cur.end),
    deps.expenses.listBetween(userId, prev.start, prev.end),
    deps.budgets ? deps.budgets.list(userId) : Promise.resolve([]),
  ]);
  const recurring =
    deps.recurring && deps.rates && deps.now
      ? await loadRecurringMonth(
          {
            recurring: deps.recurring,
            rates: deps.rates,
            marketRates: deps.marketRates,
            now: deps.now,
          },
          userId,
          month,
          rows,
        )
      : null;
  return buildMonthlySummary(month, rows, prevRows, budgets, recurring, deps.now?.());
}

async function loadRecurringMonth(
  deps: RecurringDeps,
  userId: number,
  month: Month,
  rows: ExpenseRecord[],
): Promise<RecurringMonth | null> {
  const range = monthRange(month);
  const today = todayCaracas(deps.now());
  const [templates, stored] = await Promise.all([
    deps.recurring.list(userId),
    deps.recurring.occurrencesBetween(userId, range.start, range.end),
  ]);
  if (templates.length === 0 && stored.length === 0) return null;
  const occurrences: OccurrenceLike[] = stored.map((o) => ({
    recurringId: o.recurringId,
    dueDate: o.dueDate,
    status: o.status,
    expenseId: o.expenseId,
    amountCents: o.template.amountCents,
    currency: o.template.currency,
  }));
  const variable = templates.filter((t) => t.amountCents === null).map((t) => t.id);
  const needsRate =
    range.end >= today &&
    [...templates, ...stored.map((o) => o.template)].some((t) => t.currency === "VES");
  const [lastPaid, rate] = await Promise.all([
    deps.recurring.lastPaidAmounts(userId, variable),
    needsRate
      ? resolveRate(deps.rates, userId, today, null, deps.marketRates)
      : Promise.resolve(null),
  ]);
  return recurringMonth({
    range,
    today,
    templates,
    occurrences,
    expenses: rows,
    lastPaid,
    rateMilli: rate?.rateMilli ?? null,
  });
}

/** The summary of `month` from its rows, the previous month's rows and the budgets. */
export function buildMonthlySummary(
  month: Month,
  rows: ExpenseRecord[],
  prevRows: ExpenseRecord[],
  budgets: BudgetRecord[],
  recurring: RecurringMonth | null = null,
  now?: Date,
): MonthlySummaryResult {
  const summary = summarize(rows);
  const prevSummary = summarize(prevRows);
  const toPay = recurring?.toPayUsdCents ?? 0;
  const current = now !== undefined && month >= currentMonth(now);
  return {
    month,
    summary,
    previousMonth: addMonths(month, -1),
    changePct: summary.count
      ? percentChange(summary.totalUsdCents, prevSummary.totalUsdCents)
      : null,
    budgets: budgetLines(budgets, rows),
    recurring,
    projection:
      current && recurring && recurring.pending > 0
        ? {
            spentUsdCents: summary.totalUsdCents,
            toPayUsdCents: toPay,
            projectedUsdCents: summary.totalUsdCents + toPay,
          }
        : null,
  };
}
