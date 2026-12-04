import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { deleteExpense, undoExpense } from "../../src/app/expenses/manage-expenses";
import {
  createRecurring,
  deleteRecurring,
  listRecurring,
  MAX_RECURRING_PER_USER,
  payOccurrence,
  setRecurringPaused,
  skipOccurrence,
  updateRecurring,
  type RecurringInput,
} from "../../src/app/recurring/recurring";
import { buildDeps } from "../../src/infra/d1/deps";
import { insertUser } from "../helpers";

const base: RecurringInput = {
  description: "Internet",
  category: "Servicios (luz, agua, internet)",
  paymentMethod: "Zelle",
  currency: "USD",
  amountCents: 2000,
  frequency: "monthly",
  dayOfMonth: 5,
  secondDayOfMonth: null,
  weekday: null,
  monthOfYear: null,
  mode: "confirm",
  remindDaysBefore: 0,
  startDate: "2026-12-01",
  endDate: null,
};

const at = (iso: string) => buildDeps(env, () => new Date(iso));

async function withOccurrence(
  deps = at("2026-12-05T15:00:00Z"),
  input: Partial<RecurringInput> = {},
) {
  const u = await insertUser();
  const c = await createRecurring(deps, u.id, { ...base, ...input });
  if (!c.ok) throw new Error(c.error);
  await deps.recurring.insertOccurrences([
    { recurringId: c.value.recurring.id, userId: u.id, dueDate: "2026-12-05" },
  ]);
  const [occ] = await deps.recurring.pendingOccurrences(u.id, "2026-12-31");
  if (!occ) throw new Error("no occurrence");
  return { deps, userId: u.id, recurring: c.value.recurring, occ };
}

describe("recurring templates", () => {
  it("validates the input", async () => {
    const deps = at("2026-12-04T15:00:00Z");
    const u = await insertUser();
    const bad = async (o: Partial<RecurringInput>) => {
      const r = await createRecurring(deps, u.id, { ...base, ...o });
      return r.ok ? null : r.error;
    };
    expect(await bad({ description: " " })).toBe("description");
    expect(await bad({ amountCents: 0 })).toBe("amount");
    expect(await bad({ amountCents: null, mode: "auto" })).toBe("auto_variable");
    expect(await bad({ remindDaysBefore: 8 })).toBe("remind");
    expect(await bad({ dayOfMonth: 40 })).toBe("day");
    expect(await bad({ frequency: "weekly", weekday: 0 })).toBe("weekday");
    expect(await bad({ endDate: "2026-01-01" })).toBe("end_date");
    expect(await bad({ category: "Nope" })).toBe("category");
    expect(await bad({ paymentMethod: "Nope" })).toBe("method");
    expect(await bad({ amountCents: null })).toBeNull(); // variable + confirm is fine
  });

  it(`limits active templates to ${String(MAX_RECURRING_PER_USER)}; paused ones do not count`, async () => {
    const deps = at("2026-12-04T15:00:00Z");
    const u = await insertUser();
    let first = 0;
    for (let i = 0; i < MAX_RECURRING_PER_USER; i++) {
      const r = await createRecurring(deps, u.id, { ...base, description: `R${String(i)}` });
      if (!r.ok) throw new Error(r.error);
      if (i === 0) first = r.value.recurring.id;
    }
    expect(await createRecurring(deps, u.id, base)).toEqual({ ok: false, error: "limit" });
    expect((await setRecurringPaused(deps, u.id, first, true)).ok).toBe(true);
    expect((await createRecurring(deps, u.id, base)).ok).toBe(true);
    expect(await setRecurringPaused(deps, u.id, first, false)).toEqual({
      ok: false,
      error: "limit",
    });
  });

  it("lists with the next date; edit, pause and delete only touch the owner's templates", async () => {
    const deps = at("2026-12-06T15:00:00Z");
    const a = await insertUser();
    const b = await insertUser();
    const r = await createRecurring(deps, a.id, base);
    if (!r.ok) throw new Error(r.error);
    const id = r.value.recurring.id;
    expect((await listRecurring(deps, a.id))[0]?.next).toBe("2027-01-05");
    expect(await listRecurring(deps, b.id)).toEqual([]);

    expect((await updateRecurring(deps, b.id, id, base)).ok).toBe(false);
    expect((await setRecurringPaused(deps, b.id, id, true)).ok).toBe(false);
    expect(await deleteRecurring(deps, b.id, id)).toBe(false);

    const edited = await updateRecurring(deps, a.id, id, {
      ...base,
      dayOfMonth: 10,
      amountCents: 2500,
    });
    expect(edited.ok && edited.value.recurring).toMatchObject({
      dayOfMonth: 10,
      amountCents: 2500,
    });
    await setRecurringPaused(deps, a.id, id, true);
    expect((await listRecurring(deps, a.id))[0]).toMatchObject({ next: null });
    expect(await deleteRecurring(deps, a.id, id)).toBe(true);
    expect(await listRecurring(deps, a.id)).toEqual([]);
  });

  it("warns when one template takes more than 80 % of the category budget", async () => {
    const deps = at("2026-12-04T15:00:00Z");
    const u = await insertUser();
    await deps.budgets.upsert({ userId: u.id, category: base.category, amountUsdCents: 2400 });
    const r = await createRecurring(deps, u.id, base);
    expect(r.ok && r.value.warning).toEqual({
      category: base.category,
      monthlyUsdCents: 2000,
      budgetUsdCents: 2400,
    });
    const weekly = await createRecurring(deps, u.id, {
      ...base,
      frequency: "weekly",
      weekday: 1,
      dayOfMonth: null,
      amountCents: 300,
    });
    expect(weekly.ok && weekly.value.warning).toBeNull(); // 300 × 52/12 = 1300 < 1920
  });
});

describe("occurrences", () => {
  it("pay creates a normal expense linked to the template, once", async () => {
    const { deps, userId, recurring, occ } = await withOccurrence();
    await deps.rates.upsert({
      userId,
      rateDate: "2026-12-05",
      rateMilli: 400_000,
      source: "manual",
    });
    const paid = await payOccurrence(deps, userId, occ.id);
    if (!paid.ok) throw new Error(paid.error.kind);
    expect(paid.value.expense).toMatchObject({
      description: "Internet",
      amountCents: 2000,
      amountVesCents: 800_000,
      spentOn: "2026-12-05",
      status: "Pagado",
      recurringId: recurring.id,
      rateSource: "exact",
    });
    expect(await payOccurrence(deps, userId, occ.id)).toEqual({
      ok: false,
      error: { kind: "resolved" },
    });
    expect((await deps.recurring.getOccurrence(userId, occ.id))?.expenseId).toBe(
      paid.value.expense.id,
    );
  });

  it("another user cannot pay or skip it", async () => {
    const { deps, occ } = await withOccurrence();
    const other = await insertUser();
    expect((await payOccurrence(deps, other.id, occ.id)).ok).toBe(false);
    expect(await skipOccurrence(deps, other.id, occ.id)).toEqual({ ok: false, error: "not_found" });
  });

  it("variable amounts need the amount; another amount and date can be given", async () => {
    const { deps, userId, occ } = await withOccurrence(undefined, { amountCents: null });
    expect(await payOccurrence(deps, userId, occ.id)).toEqual({
      ok: false,
      error: { kind: "amount_required" },
    });
    const r = await payOccurrence(deps, userId, occ.id, {
      amountCents: 3150,
      spentOn: "2026-12-03",
    });
    expect(r.ok && r.value.expense).toMatchObject({ amountCents: 3150, spentOn: "2026-12-03" });
  });

  it("a VES payment without a rate leaves the occurrence pending", async () => {
    const { deps, userId, occ } = await withOccurrence(at("2090-01-05T15:00:00Z"), {
      currency: "VES",
      paymentMethod: "Pago Móvil",
    });
    expect(await payOccurrence(deps, userId, occ.id)).toEqual({
      ok: false,
      error: { kind: "no_rate", date: "2090-01-05" },
    });
    expect((await deps.recurring.getOccurrence(userId, occ.id))?.status).toBe("pending");
  });

  it("a hidden category is reported so the bot can ask for it", async () => {
    const { deps, userId, occ } = await withOccurrence();
    await deps.catalog.setHidden(userId, "c2", true);
    expect(await payOccurrence(deps, userId, occ.id)).toEqual({
      ok: false,
      error: { kind: "catalog", missing: "category" },
    });
    // The bot then asks for another one with the draft buttons.
    const paid = await payOccurrence(deps, userId, occ.id, { category: "Otros" });
    expect(paid.ok && paid.value.expense.category).toBe("Otros");
  });

  it("skip resolves it without an expense", async () => {
    const { deps, userId, occ } = await withOccurrence();
    expect((await skipOccurrence(deps, userId, occ.id)).ok).toBe(true);
    expect(await skipOccurrence(deps, userId, occ.id)).toEqual({ ok: false, error: "resolved" });
    expect(await deps.recurring.pendingOccurrences(userId, "2026-12-31")).toEqual([]);
  });

  it("/borrar or undo of the generated expense puts the occurrence back to pending (9.2.5)", async () => {
    const { deps, userId, occ } = await withOccurrence();
    const paid = await payOccurrence(deps, userId, occ.id);
    if (!paid.ok) throw new Error("pay failed");
    expect(await deleteExpense(deps, userId, paid.value.expense.number)).toBe(true);
    expect(await deps.recurring.getOccurrence(userId, occ.id)).toMatchObject({
      status: "pending",
      expenseId: null,
    });
    const again = await payOccurrence(deps, userId, occ.id);
    if (!again.ok) throw new Error("pay failed");
    expect((await undoExpense(deps, userId, again.value.expense.number)).ok).toBe(true);
    expect((await deps.recurring.getOccurrence(userId, occ.id))?.status).toBe("pending");
  });

  it("deleting the template keeps the expenses it generated", async () => {
    const { deps, userId, recurring, occ } = await withOccurrence();
    const paid = await payOccurrence(deps, userId, occ.id);
    if (!paid.ok) throw new Error("pay failed");
    await deleteRecurring(deps, userId, recurring.id);
    expect(await deps.expenses.findByNumber(userId, paid.value.expense.number)).not.toBeNull();
    expect(await deps.recurring.getOccurrence(userId, occ.id)).toBeNull();
  });

  it("inserting occurrences twice does not duplicate them", async () => {
    const { deps, userId, recurring } = await withOccurrence();
    const rows = [
      { recurringId: recurring.id, userId, dueDate: "2026-12-05" },
      { recurringId: recurring.id, userId, dueDate: "2027-01-05" },
    ];
    expect(await deps.recurring.insertOccurrences(rows)).toBe(1);
    expect(await deps.recurring.insertOccurrences(rows)).toBe(0);
  });
});
