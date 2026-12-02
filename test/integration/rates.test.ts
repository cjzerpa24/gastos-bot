import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { pickRate, resolveRate } from "../../src/app/rates/resolve-rate";
import { currentRate, saveRate, setRate } from "../../src/app/rates/set-rate";
import { D1ExpensesRepo } from "../../src/infra/d1/expenses-repo";
import { D1RatesRepo } from "../../src/infra/d1/rates-repo";
import { expense, insertUser } from "../helpers";

const rates = new D1RatesRepo(env.DB);
const expenses = new D1ExpensesRepo(env.DB);

describe("pickRate", () => {
  const exact = { rateDate: "2026-12-02", rateMilli: 305_000 };
  const recent = { rateDate: "2026-11-30", rateMilli: 300_000 };
  it("applies the precedence rules", () => {
    expect(pickRate({ spentOn: "2026-12-02", explicit: 310_000, exact, recent })?.source).toBe(
      "explicit",
    );
    expect(pickRate({ spentOn: "2026-12-02", explicit: null, exact, recent })?.source).toBe(
      "exact",
    );
    expect(pickRate({ spentOn: "2026-12-02", explicit: null, exact: null, recent })).toEqual({
      rateMilli: 300_000,
      source: "recent",
      rateDate: "2026-11-30",
    });
    expect(
      pickRate({ spentOn: "2026-12-02", explicit: null, exact: null, recent: null }),
    ).toBeNull();
  });
});

describe("rates repo + resolveRate", () => {
  it("upserts, resolves exact, recent (≤3 days back) and none", async () => {
    const u = await insertUser();
    await setRate(rates, u.id, "2026-11-28", 290_000);
    await setRate(rates, u.id, "2026-11-30", 299_000);
    await setRate(rates, u.id, "2026-11-30", 300_000); // upsert
    expect((await rates.get(u.id, "2026-11-30"))?.rateMilli).toBe(300_000);

    expect(await resolveRate(rates, u.id, "2026-11-30", null)).toEqual({
      rateMilli: 300_000,
      source: "exact",
      rateDate: "2026-11-30",
    });
    expect(await resolveRate(rates, u.id, "2026-12-02", null)).toEqual({
      rateMilli: 300_000,
      source: "recent",
      rateDate: "2026-11-30",
    });
    expect(await resolveRate(rates, u.id, "2026-12-04", null)).toBeNull(); // 4 days later
    expect((await resolveRate(rates, u.id, "2026-12-04", 310_000))?.source).toBe("explicit");
    expect((await currentRate(rates, u.id, "2026-12-10"))?.rateMilli).toBe(300_000);
    expect(await currentRate(rates, u.id, "2026-01-01")).toBeNull();
  });

  it("isolates rates per user", async () => {
    const a = await insertUser();
    const b = await insertUser();
    await setRate(rates, a.id, "2026-12-02", 305_000);
    expect(await rates.get(b.id, "2026-12-02")).toBeNull();
    expect(await resolveRate(rates, b.id, "2026-12-02", null)).toBeNull();
  });
});

describe("saveRate backfills expenses without a rate", () => {
  const noRate = { rateMilli: null, amountVesCents: null };

  it("fills only that day's rate-less expenses of that user", async () => {
    const a = await insertUser();
    const b = await insertUser();
    const target = await expenses.create(
      expense(a.id, { spentOn: "2026-12-01", amountCents: 4250, amountUsdCents: 4250, ...noRate }),
    );
    const withRate = await expenses.create(expense(a.id, { spentOn: "2026-12-01" })); // 305,000 already
    const otherDay = await expenses.create(expense(a.id, { spentOn: "2026-11-30", ...noRate }));
    const otherUser = await expenses.create(expense(b.id, { spentOn: "2026-12-01", ...noRate }));

    const r = await saveRate({ rates, expenses }, a.id, "2026-12-01", 934_300);
    expect(r.filled).toBe(1);
    expect(r.rate).toEqual({
      userId: a.id,
      rateDate: "2026-12-01",
      rateMilli: 934_300,
      source: "manual",
    });

    const t = await expenses.findByNumber(a.id, target.number);
    expect(t).toMatchObject({
      rateMilli: 934_300,
      amountUsdCents: 4250,
      amountVesCents: 3_970_775,
    });
    expect((await expenses.findByNumber(a.id, withRate.number))?.rateMilli).toBe(305_000);
    expect((await expenses.findByNumber(a.id, otherDay.number))?.rateMilli).toBeNull();
    expect((await expenses.findByNumber(b.id, otherUser.number))?.rateMilli).toBeNull();

    // Idempotent: nothing left to fill, and changing the rate does not rewrite filled rows.
    expect((await saveRate({ rates, expenses }, a.id, "2026-12-01", 940_000)).filled).toBe(0);
    expect((await expenses.findByNumber(a.id, target.number))?.rateMilli).toBe(934_300);
  });

  it("computes the USD amount for rate-less VES expenses", async () => {
    const u = await insertUser();
    const e = await expenses.create(
      expense(u.id, {
        currency: "VES",
        amountCents: 1_200_000,
        rateMilli: null,
        amountUsdCents: null,
        amountVesCents: 1_200_000,
      }),
    );
    expect((await saveRate({ rates, expenses }, u.id, "2026-12-02", 305_000)).filled).toBe(1);
    expect(await expenses.findByNumber(u.id, e.number)).toMatchObject({
      rateMilli: 305_000,
      amountUsdCents: 3934,
      amountVesCents: 1_200_000,
    });
  });
});
