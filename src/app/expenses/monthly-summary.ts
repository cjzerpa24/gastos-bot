import { addMonths, monthRange, type Month } from "../../domain/dates";
import { percentChange, summarize, type MonthSummary } from "../../domain/summary";
import { budgetLines, type BudgetLine } from "../../domain/budget";
import type { BudgetRecord, BudgetsRepo, ExpenseRecord, ExpensesRepo } from "../ports";

export interface MonthlySummaryResult {
  month: Month;
  summary: MonthSummary;
  previousMonth: Month;
  /** % change of the USD total vs. the previous month (null if no data). */
  changePct: number | null;
  /** The month's budgets with their spending (empty without budgets or without the repo). */
  budgets: BudgetLine[];
}

export async function monthlySummary(
  deps: { expenses: ExpensesRepo; budgets?: BudgetsRepo },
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
  return buildMonthlySummary(month, rows, prevRows, budgets);
}

/** The summary of `month` from its rows, the previous month's rows and the budgets. */
export function buildMonthlySummary(
  month: Month,
  rows: ExpenseRecord[],
  prevRows: ExpenseRecord[],
  budgets: BudgetRecord[],
): MonthlySummaryResult {
  const summary = summarize(rows);
  const prevSummary = summarize(prevRows);
  return {
    month,
    summary,
    previousMonth: addMonths(month, -1),
    changePct: summary.count
      ? percentChange(summary.totalUsdCents, prevSummary.totalUsdCents)
      : null,
    budgets: budgetLines(budgets, rows),
  };
}
