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
    await repo.create(expense(other.id));
    expect(e1.id).toBeGreaterThan(0);

    expect((await repo.listBetween(u.id, "2026-12-01", "2027-01-01")).map((e) => e.id)).toEqual([
      e2.id,
    ]);
    expect((await repo.latest(u.id, 10)).map((e) => e.id)).toEqual([e2.id, e1.id]);
    expect((await repo.findById(u.id, e1.id))?.spentOn).toBe("2026-11-30");

    expect(await repo.findById(other.id, e1.id)).toBeNull();
    expect(await repo.updateStatus(other.id, e1.id, "Anulado")).toBe(false);
    expect(await repo.delete(other.id, e1.id)).toBe(false);

    expect(await repo.updateStatus(u.id, e1.id, "Pendiente")).toBe(true);
    expect((await repo.findById(u.id, e1.id))?.status).toBe("Pendiente");
    expect(await repo.delete(u.id, e1.id)).toBe(true);
    expect(await repo.findById(u.id, e1.id)).toBeNull();
  });

  it("enforces amount > 0 and valid currency/status", async () => {
    const u = await insertUser();
    await expect(repo.create(expense(u.id, { amountCents: 0 }))).rejects.toThrow();
    await expect(repo.create(expense(u.id, { status: "Otro" as never }))).rejects.toThrow();
  });
});
