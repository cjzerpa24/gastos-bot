import { crossedThreshold, type BudgetAlert, type BudgetLine } from "../../domain/budget";
import { compactName } from "../../domain/catalog";
import { monthRange, type Month } from "../../domain/dates";
import type { BudgetsRepo, ExpenseRecord, ExpensesRepo } from "../ports";

/** Monthly budgets per category with 80 % / 100 % alerts (PLAN 6.3). Amounts in USD cents. */

type Deps = { budgets: BudgetsRepo; expenses: ExpensesRepo };

const counts = (e: ExpenseRecord) => e.status !== "Anulado";

export async function setBudget(
  deps: Pick<Deps, "budgets">,
  userId: number,
  category: string,
  amountUsdCents: number,
): Promise<void> {
  await deps.budgets.upsert({ userId, category, amountUsdCents });
}

/**
 * Removes the budget of `name`: the exact category name, or (for a category that no longer
 * exists) the budget whose name matches ignoring case, accents and spaces.
 * Returns the removed category name, or null.
 */
export async function removeBudget(
  deps: Pick<Deps, "budgets">,
  userId: number,
  name: string,
): Promise<string | null> {
  if (await deps.budgets.delete(userId, name)) return name;
  const key = compactName(name);
  const match = (await deps.budgets.list(userId)).find((b) => compactName(b.category) === key);
  if (match && (await deps.budgets.delete(userId, match.category))) return match.category;
  return null;
}

/** Every budget with what was spent in that category in the month, most used first. */
export async function budgetStatus(
  deps: Deps,
  userId: number,
  month: Month,
): Promise<BudgetLine[]> {
  const budgets = await deps.budgets.list(userId);
  if (budgets.length === 0) return [];
  const { start, end } = monthRange(month);
  const spent = new Map<string, number>();
  for (const e of await deps.expenses.listBetween(userId, start, end)) {
    if (counts(e)) spent.set(e.category, (spent.get(e.category) ?? 0) + (e.amountUsdCents ?? 0));
  }
  return budgets
    .map((b) => ({
      category: b.category,
      limitCents: b.amountUsdCents,
      spentCents: spent.get(b.category) ?? 0,
    }))
    .sort(
      (a, b) =>
        b.spentCents * a.limitCents - a.spentCents * b.limitCents ||
        a.category.localeCompare(b.category),
    );
}

/**
 * Called right after `expense` was saved: the 80 % / 100 % alert it triggers in its category
 * and month, or null. Stateless — it fires when this expense makes spending cross a threshold.
 */
export async function budgetAlertFor(
  deps: Deps,
  userId: number,
  expense: ExpenseRecord,
): Promise<BudgetAlert | null> {
  if (!counts(expense) || !expense.amountUsdCents) return null;
  const budget = await deps.budgets.get(userId, expense.category);
  if (!budget) return null;
  const month = expense.spentOn.slice(0, 7);
  const { start, end } = monthRange(month);
  const rows = await deps.expenses.listBetween(userId, start, end);
  const after = rows
    .filter((e) => counts(e) && e.category === expense.category)
    .reduce((sum, e) => sum + (e.amountUsdCents ?? 0), 0);
  const before = after - expense.amountUsdCents;
  const threshold = crossedThreshold(before, after, budget.amountUsdCents);
  if (!threshold) return null;
  return {
    category: expense.category,
    limitCents: budget.amountUsdCents,
    spentCents: after,
    threshold,
    month,
  };
}
