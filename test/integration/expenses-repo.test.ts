import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { D1ExpensesRepo } from "../../src/infra/d1/expenses-repo";
import { expense, insertUser } from "../helpers";

const repo = new D1ExpensesRepo(env.DB);

describe("D1ExpensesRepo", () => {
  it("creates, lists by month, updates, deletes (scoped by user)", async () => {
    const u = await insertUser();
    const other = await insertUser();
    const e1 = await repo.create(expense(u.id, { spentOn: "2026-11-30" }));
    const e2 = await repo.create(expense(u.id));
    const o1 = await repo.create(expense(other.id, { description: "ajeno" }));
    expect(e1.id).toBeGreaterThan(0);

    expect((await repo.listBetween(u.id, "2026-12-01", "2027-01-01")).map((e) => e.id)).toEqual([
      e2.id,
    ]);
    expect((await repo.latest(u.id, 10)).map((e) => e.id)).toEqual([e2.id, e1.id]);
    expect((await repo.findByNumber(u.id, e1.number))?.spentOn).toBe("2026-11-30");

    // The other user's #1 is their own expense, never u's.
    expect((await repo.findByNumber(other.id, e1.number))?.id).toBe(o1.id);
    expect(await repo.findByNumber(other.id, e2.number)).toBeNull();
    expect(await repo.updateStatus(other.id, e2.number, "Anulado")).toBe(false);
    expect(await repo.delete(other.id, e2.number)).toBe(false);

    expect(await repo.updateStatus(u.id, e1.number, "Pendiente")).toBe(true);
    expect((await repo.findByNumber(u.id, e1.number))?.status).toBe("Pendiente");
    expect(await repo.delete(u.id, e1.number)).toBe(true);
    expect(await repo.findByNumber(u.id, e1.number)).toBeNull();
  });

  it("numbers expenses per user, starting at 1, never reusing a number", async () => {
    const a = await insertUser();
    const b = await insertUser();
    const a1 = await repo.create(expense(a.id));
    const b1 = await repo.create(expense(b.id));
    const a2 = await repo.create(expense(a.id));
    expect([a1.number, a2.number, b1.number]).toEqual([1, 2, 1]);
    await repo.delete(a.id, a2.number);
    expect((await repo.create(expense(a.id))).number).toBe(3);
  });

  it("enforces amount > 0 and valid currency/status", async () => {
    const u = await insertUser();
    await expect(repo.create(expense(u.id, { amountCents: 0 }))).rejects.toThrow();
    await expect(repo.create(expense(u.id, { status: "Otro" as never }))).rejects.toThrow();
  });
});
