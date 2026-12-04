import { byName, type Catalog } from "../../domain/catalog";
import { addDays, todayCaracas } from "../../domain/dates";
import { usdFromVes } from "../../domain/money";
import {
  nextOccurrence,
  perMonthFactor,
  ruleError,
  type RecurrenceRule,
} from "../../domain/recurrence";
import { err, ok, type Result } from "../../domain/result";
import { loadCatalog } from "../catalog/user-catalog";
import type { AppDeps } from "../deps";
import { registerExpense } from "../expenses/register-expense";
import type {
  ExpenseRecord,
  NewRecurring,
  OccurrenceWithTemplate,
  RecurringMode,
  RecurringRecord,
} from "../ports";
import { resolveRate, type ResolvedRate } from "../rates/resolve-rate";
import type { BudgetAlert } from "../../domain/budget";

/** Active (not paused) templates per user (PLAN 9.0). */
export const MAX_RECURRING_PER_USER = 50;
export const MAX_DESCRIPTION = 80;
export const MAX_REMIND_DAYS = 7;
/** A pending occurrence gets one follow-up this many days after its due date. */
export const FOLLOWUP_DAYS = 3;

export type RecurringInput = Omit<NewRecurring, "userId" | "paused"> & { paused?: boolean };

export type RecurringError =
  | "description"
  | "amount"
  | "auto_variable"
  | "remind"
  | "day"
  | "weekday"
  | "month"
  | "end_date"
  | "category"
  | "method"
  | "limit"
  | "not_found";

export interface BudgetWarning {
  category: string;
  monthlyUsdCents: number;
  budgetUsdCents: number;
}

type Deps = Pick<AppDeps, "recurring" | "catalog" | "budgets" | "rates" | "marketRates" | "now">;

function validate(input: RecurringInput, catalog: Catalog): RecurringError | null {
  const description = input.description.trim();
  if (!description || description.length > MAX_DESCRIPTION) return "description";
  if (
    input.amountCents !== null &&
    (!Number.isInteger(input.amountCents) || input.amountCents <= 0)
  )
    return "amount";
  if (input.amountCents === null && input.mode === "auto") return "auto_variable";
  if (
    !Number.isInteger(input.remindDaysBefore) ||
    input.remindDaysBefore < 0 ||
    input.remindDaysBefore > MAX_REMIND_DAYS
  )
    return "remind";
  const rule = ruleError({ ...input, paused: false });
  if (rule) return rule as RecurringError;
  if (!byName(catalog.categories, input.category)) return "category";
  if (!byName(catalog.methods, input.paymentMethod)) return "method";
  return null;
}

/** Warns when the template alone takes more than 80 % of its category's budget (9.2.11). */
async function budgetWarning(
  deps: Deps,
  userId: number,
  r: RecurringInput,
): Promise<BudgetWarning | null> {
  if (r.amountCents === null) return null;
  const budget = await deps.budgets.get(userId, r.category);
  if (!budget) return null;
  let usd = r.amountCents;
  if (r.currency === "VES") {
    const today = todayCaracas(deps.now());
    const rate = await resolveRate(deps.rates, userId, today, null, deps.marketRates);
    if (!rate) return null;
    usd = usdFromVes(r.amountCents, rate.rateMilli);
  }
  const monthly = Math.round(usd * perMonthFactor(r.frequency));
  return monthly * 100 > budget.amountUsdCents * 80
    ? { category: r.category, monthlyUsdCents: monthly, budgetUsdCents: budget.amountUsdCents }
    : null;
}

export async function createRecurring(
  deps: Deps,
  userId: number,
  input: RecurringInput,
): Promise<Result<{ recurring: RecurringRecord; warning: BudgetWarning | null }, RecurringError>> {
  const catalog = await loadCatalog(deps.catalog, userId);
  const invalid = validate(input, catalog);
  if (invalid) return err(invalid);
  if ((await deps.recurring.countActive(userId)) >= MAX_RECURRING_PER_USER) return err("limit");
  const recurring = await deps.recurring.create({
    ...input,
    description: input.description.trim(),
    userId,
    paused: false,
  });
  return ok({ recurring, warning: await budgetWarning(deps, userId, input) });
}

export async function updateRecurring(
  deps: Deps,
  userId: number,
  id: number,
  input: RecurringInput,
): Promise<Result<{ recurring: RecurringRecord; warning: BudgetWarning | null }, RecurringError>> {
  const current = await deps.recurring.get(userId, id);
  if (!current) return err("not_found");
  const catalog = await loadCatalog(deps.catalog, userId);
  const invalid = validate(input, catalog);
  if (invalid) return err(invalid);
  const next: NewRecurring = {
    ...input,
    description: input.description.trim(),
    userId,
    paused: current.paused,
  };
  await deps.recurring.update(userId, id, next);
  const recurring = await deps.recurring.get(userId, id);
  if (!recurring) return err("not_found");
  return ok({ recurring, warning: await budgetWarning(deps, userId, input) });
}

export async function setRecurringPaused(
  deps: Pick<Deps, "recurring">,
  userId: number,
  id: number,
  paused: boolean,
): Promise<Result<RecurringRecord, "not_found" | "limit">> {
  const current = await deps.recurring.get(userId, id);
  if (!current) return err("not_found");
  if (!paused && current.paused) {
    if ((await deps.recurring.countActive(userId)) >= MAX_RECURRING_PER_USER) return err("limit");
  }
  await deps.recurring.setPaused(userId, id, paused);
  return ok({ ...current, paused });
}

/** Deletes the template and its occurrences; expenses already generated are kept. */
export function deleteRecurring(deps: Pick<Deps, "recurring">, userId: number, id: number) {
  return deps.recurring.delete(userId, id);
}

/** Templates with their next date (from today on, today included). */
export async function listRecurring(
  deps: Pick<Deps, "recurring" | "now">,
  userId: number,
): Promise<{ recurring: RecurringRecord; next: string | null }[]> {
  const today = todayCaracas(deps.now());
  return (await deps.recurring.list(userId)).map((r) => ({
    recurring: r,
    next: nextOccurrence(r, addDays(today, -1)),
  }));
}

export type PayError =
  | { kind: "not_found" }
  | { kind: "resolved" }
  | { kind: "amount_required" }
  | { kind: "amount" }
  | { kind: "catalog"; missing: "category" | "method" }
  | { kind: "no_rate"; date: string };

export interface PaidOccurrence {
  expense: ExpenseRecord;
  rate: ResolvedRate | null;
  budgetAlert: BudgetAlert | null;
  occurrence: OccurrenceWithTemplate;
}

/**
 * Pays an occurrence: claims it (so a double tap pays once), then registers a normal expense
 * with the template's data (PLAN 9.0). If the expense cannot be registered, the occurrence goes
 * back to pending. `spentOn` defaults to today (the actual payment day).
 */
export async function payOccurrence(
  deps: Pick<
    AppDeps,
    "recurring" | "catalog" | "expenses" | "rates" | "marketRates" | "budgets" | "now"
  >,
  userId: number,
  occurrenceId: number,
  opts: { amountCents?: number | null; spentOn?: string } = {},
): Promise<Result<PaidOccurrence, PayError>> {
  const occ = await deps.recurring.getOccurrence(userId, occurrenceId);
  if (!occ) return err({ kind: "not_found" });
  if (occ.status !== "pending") return err({ kind: "resolved" });
  const t = occ.template;
  const amount = opts.amountCents ?? t.amountCents;
  if (amount === null) return err({ kind: "amount_required" });
  if (!Number.isInteger(amount) || amount <= 0) return err({ kind: "amount" });
  const catalog = await loadCatalog(deps.catalog, userId);
  const category = byName(catalog.categories, t.category);
  if (!category) return err({ kind: "catalog", missing: "category" });
  const method = byName(catalog.methods, t.paymentMethod);
  if (!method) return err({ kind: "catalog", missing: "method" });

  if (!(await deps.recurring.claimOccurrence(userId, occurrenceId, "paid", deps.now())))
    return err({ kind: "resolved" });
  const r = await registerExpense(
    deps,
    userId,
    {
      amountCents: amount,
      currency: t.currency,
      rateMilli: null,
      spentOn: opts.spentOn ?? todayCaracas(deps.now()),
      category,
      method,
      status: "Pagado",
      description: t.description,
      note: null,
    },
    t.id,
  );
  if (!r.ok) {
    await deps.recurring.releaseOccurrence(userId, occurrenceId);
    return err(r.error);
  }
  await deps.recurring.attachExpense(userId, occurrenceId, r.value.expense.id);
  return ok({ ...r.value, occurrence: { ...occ, status: "paid", expenseId: r.value.expense.id } });
}

export async function skipOccurrence(
  deps: Pick<AppDeps, "recurring" | "now">,
  userId: number,
  occurrenceId: number,
): Promise<Result<OccurrenceWithTemplate, "not_found" | "resolved">> {
  const occ = await deps.recurring.getOccurrence(userId, occurrenceId);
  if (!occ) return err("not_found");
  if (!(await deps.recurring.claimOccurrence(userId, occurrenceId, "skipped", deps.now())))
    return err("resolved");
  return ok({ ...occ, status: "skipped" });
}

export type { RecurrenceRule, RecurringMode };
