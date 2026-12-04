import type { Status } from "../../domain/catalog";
import { err, ok, type Result } from "../../domain/result";
import type { ExpenseRecord, ExpensesRepo, RecurringRepo } from "../ports";

export const UNDO_WINDOW_MS = 10 * 60_000;
export const MAX_LATEST = 20;
export const DEFAULT_LATEST = 10;

type Deps = { expenses: ExpensesRepo; now: () => Date };

export function latestExpenses(deps: Pick<Deps, "expenses">, userId: number, n?: number) {
  const limit = Math.min(Math.max(Math.trunc(n ?? DEFAULT_LATEST), 1), MAX_LATEST);
  return deps.expenses.latest(userId, limit);
}

export function getExpense(deps: Pick<Deps, "expenses">, userId: number, id: number) {
  return deps.expenses.findByNumber(userId, id);
}

/**
 * Deletes an expense. If it paid a recurring occurrence, that occurrence goes back to pending
 * so it is not lost silently (PLAN 9.0).
 */
export async function deleteExpense(
  deps: Pick<Deps, "expenses"> & { recurring?: RecurringRepo },
  userId: number,
  id: number,
): Promise<boolean> {
  const e = deps.recurring ? await deps.expenses.findByNumber(userId, id) : null;
  if (!(await deps.expenses.delete(userId, id))) return false;
  if (e?.recurringId && deps.recurring) await deps.recurring.reopenByExpense(userId, e.id);
  return true;
}

/** "Deshacer": deletes the expense only within 10 minutes of its creation. */
export async function undoExpense(
  deps: Deps & { recurring?: RecurringRepo },
  userId: number,
  id: number,
): Promise<Result<ExpenseRecord, "not_found" | "expired">> {
  const e = await deps.expenses.findByNumber(userId, id);
  if (!e) return err("not_found");
  const created = new Date(`${e.createdAt.replace(" ", "T")}Z`).getTime();
  if (deps.now().getTime() - created > UNDO_WINDOW_MS) return err("expired");
  await deps.expenses.delete(userId, id);
  if (e.recurringId && deps.recurring) await deps.recurring.reopenByExpense(userId, e.id);
  return ok(e);
}

export async function changeStatus(
  deps: Pick<Deps, "expenses">,
  userId: number,
  id: number,
  status: Status,
): Promise<ExpenseRecord | null> {
  if (!(await deps.expenses.updateStatus(userId, id, status))) return null;
  return deps.expenses.findByNumber(userId, id);
}
