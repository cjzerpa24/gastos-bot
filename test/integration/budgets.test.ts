import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  budgetAlertFor,
  budgetStatus,
  removeBudget,
  setBudget,
} from "../../src/app/budgets/budgets";
import { registerExpense, type ExpenseInput } from "../../src/app/expenses/register-expense";
import { findCategory, findPaymentMethod } from "../../src/domain/catalog";
import { D1BudgetsRepo } from "../../src/infra/d1/budgets-repo";
import { D1ExpensesRepo } from "../../src/infra/d1/expenses-repo";
import { D1RatesRepo } from "../../src/infra/d1/rates-repo";
import { expense, insertUser } from "../helpers";

const budgets = new D1BudgetsRepo(env.DB);
const expenses = new D1ExpensesRepo(env.DB);
const deps = { budgets, expenses, rates: new D1RatesRepo(env.DB) };

const food = (() => {
  const r = findCategory("comida");
  if (!r.ok) throw new Error();
  return r.value;
})();
const cash = (() => {
  const r = findPaymentMethod("efectivo", "USD");
  if (!r.ok) throw new Error();
  return r.value;
})();
const input = (o: Partial<ExpenseInput> = {}): ExpenseInput => ({
  amountCents: 10_000,
  currency: "USD",
  rateMilli: null,
  spentOn: "2026-12-05",
  category: food,
  method: cash,
  status: "Pagado",
  description: "mercado",
  note: null,
  ...o,
});

describe("budgets repo", () => {
  it("upserts, lists, gets and deletes per user", async () => {
    const a = await insertUser();
    const b = await insertUser();
    await setBudget(deps, a.id, "Alimentación", 30_000);
    await setBudget(deps, a.id, "Alimentación", 35_000);
    await setBudget(deps, a.id, "Salud", 5_000);
    expect(await budgets.list(a.id)).toEqual([
      { userId: a.id, category: "Alimentación", amountUsdCents: 35_000 },
      { userId: a.id, category: "Salud", amountUsdCents: 5_000 },
    ]);
    // User B sees nothing of A.
    expect(await budgets.list(b.id)).toEqual([]);
    expect(await budgets.get(b.id, "Salud")).toBeNull();
    expect(await removeBudget(deps, b.id, "Salud")).toBeNull();

    expect(await removeBudget(deps, a.id, "salud")).toBe("Salud"); // by compact name
    expect(await removeBudget(deps, a.id, "Salud")).toBeNull();
    expect(await budgets.list(a.id)).toHaveLength(1);
  });
});

describe("budgetStatus", () => {
  it("sums the month's non-voided expenses per budgeted category, most used first", async () => {
    const u = await insertUser();
    const other = await insertUser();
    await setBudget(deps, u.id, "Alimentación", 30_000);
    await setBudget(deps, u.id, "Salud", 5_000);
    await setBudget(deps, u.id, "Viajes", 100_000);
    await expenses.create(expense(u.id, { spentOn: "2026-12-01", amountUsdCents: 10_000 }));
    await expenses.create(expense(u.id, { spentOn: "2026-12-31", amountUsdCents: 5_000 }));
    await expenses.create(expense(u.id, { spentOn: "2026-12-10", status: "Anulado" }));
    await expenses.create(expense(u.id, { spentOn: "2026-11-30", amountUsdCents: 99_000 }));
    await expenses.create(expense(u.id, { category: "Salud", amountUsdCents: 4_500 }));
    await expenses.create(expense(other.id, { amountUsdCents: 99_000 }));

    expect(await budgetStatus(deps, u.id, "2026-12")).toEqual([
      { category: "Salud", limitCents: 5_000, spentCents: 4_500 },
      { category: "Alimentación", limitCents: 30_000, spentCents: 15_000 },
      { category: "Viajes", limitCents: 100_000, spentCents: 0 },
    ]);
    expect(await budgetStatus(deps, other.id, "2026-12")).toEqual([]);
  });
});

describe("budget alerts on registerExpense", () => {
  it("alerts once at 80 % and once at 100 %, in the expense's month", async () => {
    const u = await insertUser();
    await setBudget(deps, u.id, "Alimentación", 30_000); // $300
    const add = async (o: Partial<ExpenseInput>) => {
      const r = await registerExpense(deps, u.id, input(o));
      if (!r.ok) throw new Error("register failed");
      return r.value.budgetAlert;
    };
    expect(await add({ amountCents: 20_000 })).toBeNull(); // 66 %
    expect(await add({ amountCents: 4_000 })).toEqual({
      category: "Alimentación",
      limitCents: 30_000,
      spentCents: 24_000,
      threshold: 80,
      month: "2026-12",
    });
    expect(await add({ amountCents: 1_000 })).toBeNull(); // 83 %: already alerted
    expect(await add({ status: "Anulado", amountCents: 50_000 })).toBeNull();
    expect(await add({ amountCents: 5_000 })).toMatchObject({ threshold: 100, spentCents: 30_000 });
    expect(await add({ amountCents: 5_000 })).toBeNull();
    // Another month starts from zero; another category has no budget.
    expect(await add({ spentOn: "2027-01-02", amountCents: 29_000 })).toMatchObject({
      threshold: 80,
      month: "2027-01",
    });
    const health = findCategory("salud");
    if (!health.ok) throw new Error();
    expect(await add({ category: health.value, amountCents: 900_000 })).toBeNull();
  });

  it("VES expenses count with their USD amount; without the repo there is no alert", async () => {
    const u = await insertUser();
    await setBudget(deps, u.id, "Alimentación", 1_000); // $10
    const r = await registerExpense(
      deps,
      u.id,
      input({ currency: "VES", amountCents: 300_000, rateMilli: 300_000 }), // Bs 3.000 = $10
    );
    expect(r.ok && r.value.budgetAlert).toMatchObject({ threshold: 100, spentCents: 1_000 });
    const plain = await registerExpense(
      { expenses, rates: deps.rates },
      u.id,
      input({ amountCents: 1_000 }),
    );
    expect(plain.ok && plain.value.budgetAlert).toBeNull();
  });

  it("budgetAlertFor ignores voided expenses and categories without a budget", async () => {
    const u = await insertUser();
    const e = await expenses.create(expense(u.id, { status: "Anulado" }));
    expect(await budgetAlertFor(deps, u.id, e)).toBeNull();
    const f = await expenses.create(expense(u.id));
    expect(await budgetAlertFor(deps, u.id, f)).toBeNull();
  });
});
