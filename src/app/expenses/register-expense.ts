import type { CatalogEntry, Status } from "../../domain/catalog";
import type { Currency } from "../../domain/money";
import { usdFromVes, vesFromUsd } from "../../domain/money";
import { err, ok, type Result } from "../../domain/result";
import type { BudgetAlert } from "../../domain/budget";
import { budgetAlertFor } from "../budgets/budgets";
import type {
  BudgetsRepo,
  ExpenseRecord,
  ExpensesRepo,
  MarketRatesRepo,
  RatesRepo,
} from "../ports";
import { resolveRate, type ResolvedRate } from "../rates/resolve-rate";

export interface ExpenseInput {
  amountCents: number;
  currency: Currency;
  rateMilli: number | null;
  spentOn: string;
  category: CatalogEntry;
  method: CatalogEntry;
  status: Status;
  description: string;
  note: string | null;
}

export type RegisterExpenseError = { kind: "no_rate"; date: string };

/** Computes both amounts from the resolved rate (integer math only). */
export function computeAmounts(
  currency: Currency,
  amountCents: number,
  rateMilli: number | null,
): { usd: number | null; ves: number | null } {
  if (currency === "USD") {
    return { usd: amountCents, ves: rateMilli ? vesFromUsd(amountCents, rateMilli) : null };
  }
  return { usd: rateMilli ? usdFromVes(amountCents, rateMilli) : null, ves: amountCents };
}

export async function registerExpense(
  deps: {
    expenses: ExpensesRepo;
    rates: RatesRepo;
    marketRates?: MarketRatesRepo;
    /** When given, the result carries the 80 % / 100 % budget alert this expense triggers. */
    budgets?: BudgetsRepo;
    now?: () => Date;
  },
  userId: number,
  input: ExpenseInput,
  /** Template that generated this expense (PLAN 9). */
  recurringId: number | null = null,
): Promise<
  Result<
    { expense: ExpenseRecord; rate: ResolvedRate | null; budgetAlert: BudgetAlert | null },
    RegisterExpenseError
  >
> {
  const rate = await resolveRate(
    deps.rates,
    userId,
    input.spentOn,
    input.rateMilli,
    deps.marketRates,
  );
  if (!rate && input.currency === "VES") return err({ kind: "no_rate", date: input.spentOn });
  const { usd, ves } = computeAmounts(input.currency, input.amountCents, rate?.rateMilli ?? null);
  const expense = await deps.expenses.create({
    userId,
    spentOn: input.spentOn,
    description: input.description,
    category: input.category.name,
    currency: input.currency,
    amountCents: input.amountCents,
    rateMilli: rate?.rateMilli ?? null,
    rateSource: rate?.source ?? null,
    amountUsdCents: usd,
    amountVesCents: ves,
    paymentMethod: input.method.name,
    status: input.status,
    note: input.note,
    recurringId,
    ...(deps.now ? { createdAt: deps.now() } : {}),
  });
  const budgetAlert = deps.budgets
    ? await budgetAlertFor({ budgets: deps.budgets, expenses: deps.expenses }, userId, expense)
    : null;
  return ok({ expense, rate, budgetAlert });
}
