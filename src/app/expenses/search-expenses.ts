import { addDays } from "../../domain/dates";
import type { ExpenseFilter } from "../../domain/expense-filter";
import { summarize, timeSeries } from "../../domain/summary";
import type { ExpensesRepo } from "../ports";
import { buildCsv } from "./export-csv";

/** Web dashboard and expense list (PLAN Fase 7). Every query is scoped by `userId`. */

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;
export const MAX_EXPORT_ROWS = 5000;

type Deps = { expenses: ExpensesRepo };

export async function searchExpenses(
  deps: Deps,
  userId: number,
  filter: ExpenseFilter,
  page = 1,
  pageSize = DEFAULT_PAGE_SIZE,
) {
  const size = Math.min(Math.max(Math.trunc(pageSize) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const p = Math.max(Math.trunc(page) || 1, 1);
  const r = await deps.expenses.search(userId, filter, size, (p - 1) * size);
  return { expenses: r.rows, total: r.total, sumUsdCents: r.sumUsdCents, page: p, pageSize: size };
}

export async function dashboard(deps: Deps, userId: number, from: string, to: string) {
  const rows = await deps.expenses.listBetween(userId, from, addDays(to, 1));
  return { from, to, summary: summarize(rows), series: timeSeries(rows, from, to) };
}

export async function exportFilteredCsv(deps: Deps, userId: number, filter: ExpenseFilter) {
  const r = await deps.expenses.search(userId, filter, MAX_EXPORT_ROWS, 0);
  return {
    filename: `gastos-${filter.from}_${filter.to}.csv`,
    bytes: new TextEncoder().encode(buildCsv([...r.rows].reverse())),
    count: r.rows.length,
    truncated: r.total > r.rows.length,
  };
}
