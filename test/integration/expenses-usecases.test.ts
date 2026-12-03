import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { monthlySummary } from "../../src/app/expenses/monthly-summary";
import {
  computeAmounts,
  registerExpense,
  type ExpenseInput,
} from "../../src/app/expenses/register-expense";
import { setRate } from "../../src/app/rates/set-rate";
import { findCategory, findPaymentMethod } from "../../src/domain/catalog";
import { D1ExpensesRepo } from "../../src/infra/d1/expenses-repo";
import { D1RatesRepo } from "../../src/infra/d1/rates-repo";
import { expense, insertUser } from "../helpers";

const deps = { expenses: new D1ExpensesRepo(env.DB), rates: new D1RatesRepo(env.DB) };
const cat = (s: string) => {
  const r = findCategory(s);
  if (!r.ok) throw new Error();
  return r.value;
};
const met = (s: string) => {
  const r = findPaymentMethod(s, "USD");
  if (!r.ok) throw new Error();
  return r.value;
};
const input = (o: Partial<ExpenseInput> = {}): ExpenseInput => ({
  amountCents: 2500,
  currency: "USD",
  rateMilli: null,
  spentOn: "2026-12-02",
  category: cat("comida"),
  method: met("cash"),
  status: "Pagado",
  description: "almuerzo",
  note: null,
  ...o,
});

describe("computeAmounts", () => {
  it("converts in both directions", () => {
    expect(computeAmounts("USD", 2500, 305_000)).toEqual({ usd: 2500, ves: 762_500 });
    expect(computeAmounts("USD", 2500, null)).toEqual({ usd: 2500, ves: null });
    expect(computeAmounts("VES", 1_200_000, 305_000)).toEqual({ usd: 3934, ves: 1_200_000 });
    expect(computeAmounts("VES", 1_200_000, null)).toEqual({ usd: null, ves: 1_200_000 });
  });
});

describe("registerExpense", () => {
  it("stores USD without a rate and VES with the resolved rate", async () => {
    const u = await insertUser();
    const usd = await registerExpense(deps, u.id, input());
    expect(usd.ok && usd.value.expense).toMatchObject({
      amountUsdCents: 2500,
      amountVesCents: null,
      rateMilli: null,
    });

    const noRate = await registerExpense(
      deps,
      u.id,
      input({ currency: "VES", amountCents: 1_200_000 }),
    );
    expect(noRate).toEqual({ ok: false, error: { kind: "no_rate", date: "2026-12-02" } });

    await setRate(deps.rates, u.id, "2026-11-30", 305_000);
    const ves = await registerExpense(
      deps,
      u.id,
      input({ currency: "VES", amountCents: 1_200_000 }),
    );
    expect(ves.ok && ves.value.rate).toEqual({
      rateMilli: 305_000,
      source: "recent",
      rateDate: "2026-11-30",
    });
    expect(ves.ok && ves.value.expense).toMatchObject({
      amountUsdCents: 3934,
      amountVesCents: 1_200_000,
    });

    const explicit = await registerExpense(deps, u.id, input({ rateMilli: 310_000 }));
    expect(explicit.ok && explicit.value.expense.amountVesCents).toBe(775_000);
  });
});

describe("monthlySummary", () => {
  it("summarizes the month and compares to the previous one", async () => {
    const u = await insertUser();
    await deps.expenses.create(expense(u.id, { spentOn: "2026-10-05", amountUsdCents: 10_000 }));
    await deps.expenses.create(expense(u.id, { spentOn: "2026-11-05", amountUsdCents: 11_200 }));
    await deps.expenses.create(expense(u.id, { spentOn: "2026-11-06", status: "Anulado" }));
    const r = await monthlySummary(deps, u.id, "2026-11");
    expect(r.previousMonth).toBe("2026-10");
    expect(r.summary.count).toBe(1);
    expect(r.changePct).toBe(12);
    expect((await monthlySummary(deps, u.id, "2026-09")).changePct).toBeNull();
  });
});
