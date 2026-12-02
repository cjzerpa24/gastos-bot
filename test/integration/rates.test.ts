import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { pickRate, resolveRate } from "../../src/app/rates/resolve-rate";
import { currentRate, setRate } from "../../src/app/rates/set-rate";
import { D1RatesRepo } from "../../src/infra/d1/rates-repo";
import { insertUser } from "../helpers";

const rates = new D1RatesRepo(env.DB);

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
