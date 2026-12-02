import { addMonths, monthRange, type Month } from "../../domain/dates";
import { percentChange, summarize, type MonthSummary } from "../../domain/summary";
import type { ExpensesRepo } from "../ports";

export interface MonthlySummaryResult {
  month: Month;
  summary: MonthSummary;
  previousMonth: Month;
  /** % change of the USD total vs. the previous month (null if no data). */
  changePct: number | null;
}

export async function monthlySummary(
  deps: { expenses: ExpensesRepo },
  userId: number,
  month: Month,
): Promise<MonthlySummaryResult> {
  const previousMonth = addMonths(month, -1);
  const cur = monthRange(month);
  const prev = monthRange(previousMonth);
  const [rows, prevRows] = await Promise.all([
    deps.expenses.listBetween(userId, cur.start, cur.end),
    deps.expenses.listBetween(userId, prev.start, prev.end),
  ]);
  const summary = summarize(rows);
  const prevSummary = summarize(prevRows);
  return {
    month,
    summary,
    previousMonth,
    changePct: summary.count
      ? percentChange(summary.totalUsdCents, prevSummary.totalUsdCents)
      : null,
  };
}
