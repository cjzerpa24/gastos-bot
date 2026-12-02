import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  changeStatus,
  deleteExpense,
  getExpense,
  latestExpenses,
  undoExpense,
} from "../../src/app/expenses/manage-expenses";
import { D1ExpensesRepo } from "../../src/infra/d1/expenses-repo";
import { expense, insertUser } from "../helpers";

const expenses = new D1ExpensesRepo(env.DB);
const t0 = new Date("2026-12-02T15:00:00Z");

describe("manage expenses", () => {
  it("undoes only within 10 minutes and only own expenses", async () => {
    const u = await insertUser();
    const other = await insertUser();
    const e = await expenses.create({ ...expense(u.id), createdAt: t0 });
    const at = (ms: number) => ({ expenses, now: () => new Date(t0.getTime() + ms) });

    expect(await undoExpense(at(0), other.id, e.id)).toEqual({ ok: false, error: "not_found" });
    expect(await undoExpense(at(11 * 60_000), u.id, e.id)).toEqual({ ok: false, error: "expired" });
    expect((await undoExpense(at(9 * 60_000), u.id, e.id)).ok).toBe(true);
    expect(await getExpense({ expenses }, u.id, e.id)).toBeNull();
  });

  it("lists latest with clamped limits, changes status and deletes", async () => {
    const u = await insertUser();
    for (let i = 0; i < 3; i++) await expenses.create(expense(u.id, { description: `g${i}` }));
    expect((await latestExpenses({ expenses }, u.id)).length).toBe(3);
    expect((await latestExpenses({ expenses }, u.id, 1)).map((e) => e.description)).toEqual(["g2"]);
    expect((await latestExpenses({ expenses }, u.id, 0)).length).toBe(1);
    expect((await latestExpenses({ expenses }, u.id, 999)).length).toBe(3);

    const [first] = await latestExpenses({ expenses }, u.id, 1);
    expect((await changeStatus({ expenses }, u.id, first!.id, "Anulado"))?.status).toBe("Anulado");
    expect(await changeStatus({ expenses }, u.id + 999_999, first!.id, "Pagado")).toBeNull();
    expect(await deleteExpense({ expenses }, u.id, first!.id)).toBe(true);
    expect(await deleteExpense({ expenses }, u.id, first!.id)).toBe(false);
  });
});
