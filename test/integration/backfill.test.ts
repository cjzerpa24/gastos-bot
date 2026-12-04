import { env } from "cloudflare:workers";
import type { Api } from "grammy";
import { describe, expect, it } from "vitest";
import { hashNewPassword } from "../../src/app/auth/change-password";
import { registerUser } from "../../src/app/auth/register";
import type { MarketRateSource } from "../../src/app/rates/market-rates";
import { backfillMissingRates, BACKFILL_MAX } from "../../src/app/rates/backfill";
import { buildDeps } from "../../src/infra/d1/deps";
import { CRON_MARKET, runScheduled } from "../../src/scheduled";
import { nextTgId } from "../helpers";

// Each test uses its own dates: the backfill scans every user's recent expenses.

const api = { sendMessage: () => Promise.resolve({}) } as unknown as Api;

async function setup(at: Date) {
  const deps = buildDeps(env, () => at);
  const tg = nextTgId();
  const r = await registerUser(deps, {
    telegramUserId: tg,
    identifier: { kind: "email", value: `fill${String(tg)}@example.com` },
    phoneVerified: false,
    password: await hashNewPassword(deps, "Gastos2026"),
  });
  if (!r.ok) throw new Error(r.error);
  const userId = r.value.userId;
  const add = (spentOn: string, currency: "USD" | "VES", cents: number, rateMilli: number | null) =>
    deps.expenses.create({
      userId,
      spentOn,
      description: "x",
      category: "Comida",
      currency,
      amountCents: cents,
      rateMilli,
      amountUsdCents:
        currency === "USD" ? cents : rateMilli ? Math.round((cents * 1000) / rateMilli) : null,
      amountVesCents:
        currency === "VES" ? cents : rateMilli ? Math.round((cents * rateMilli) / 1000) : null,
      paymentMethod: "Efectivo",
      status: "Pagado",
      note: null,
    });
  return { deps, userId, add };
}

const bcv = (date: string, rateMilli: number): MarketRateSource => ({
  fetchLatest: () =>
    Promise.resolve([
      {
        market: "bcv",
        pair: "USD/VES",
        rateDate: date,
        rateMilli,
        sourceUpdatedAt: `${date}T01:00:00.000Z`,
      },
    ]),
});

describe("rate backfill after the market download", () => {
  it("fills an expense without a rate when the BCV rate arrives; leaves the others alone", async () => {
    const at = new Date("2070-05-12T21:30:00Z");
    const { deps, userId, add } = await setup(at);
    const usd = await add("2070-05-12", "USD", 1000, null);
    const ves = await add("2070-05-11", "VES", 50_000, null);
    const withRate = await add("2070-05-12", "USD", 2000, 300_000);
    const old = await add("2070-04-01", "USD", 500, null); // outside the lookback window

    await runScheduled(CRON_MARKET, deps, api, { market: bcv("2070-05-11", 500_000) });

    const get = async (n: number) => deps.expenses.findByNumber(userId, n);
    expect(await get(usd.number)).toMatchObject({
      rateMilli: 500_000,
      amountUsdCents: 1000,
      amountVesCents: 500_000,
    });
    expect(await get(ves.number)).toMatchObject({ rateMilli: 500_000, amountUsdCents: 100 });
    expect(await get(withRate.number)).toMatchObject({
      rateMilli: 300_000,
      amountVesCents: 600_000,
    });
    expect((await get(old.number))?.rateMilli).toBeNull();
  });

  it("an own rate of the day wins over the BCV, like resolveRate", async () => {
    const at = new Date("2071-08-20T21:30:00Z");
    const { deps, userId, add } = await setup(at);
    const e = await add("2071-08-20", "USD", 1000, null);
    await deps.rates.upsert({
      userId,
      rateDate: "2071-08-20",
      rateMilli: 410_000,
      source: "manual",
    });
    await deps.marketRates.upsert({
      market: "bcv",
      pair: "USD/VES",
      rateDate: "2071-08-20",
      rateMilli: 400_000,
      sourceUpdatedAt: "2071-08-20T01:00:00.000Z",
    });
    await backfillMissingRates(deps);
    expect((await deps.expenses.findByNumber(userId, e.number))?.rateMilli).toBe(410_000);
  });

  it(`fills at most ${String(BACKFILL_MAX)} per run; the next run continues`, async () => {
    const at = new Date("2072-02-10T13:00:00Z");
    const { deps, add } = await setup(at);
    for (let i = 0; i < BACKFILL_MAX + 5; i++) await add("2072-02-10", "USD", 100 + i, null);
    await deps.marketRates.upsert({
      market: "bcv",
      pair: "USD/VES",
      rateDate: "2072-02-09",
      rateMilli: 600_000,
      sourceUpdatedAt: "2072-02-09T01:00:00.000Z",
    });
    expect(await backfillMissingRates(deps)).toEqual({ candidates: 20, filled: 20 });
    expect(await backfillMissingRates(deps)).toEqual({ candidates: 5, filled: 5 });
    expect(await backfillMissingRates(deps)).toEqual({ candidates: 0, filled: 0 });
  });

  it("without any rate, nothing is filled", async () => {
    const at = new Date("2073-03-03T13:00:00Z");
    const { deps, add } = await setup(at);
    await add("2073-03-03", "USD", 100, null);
    expect(await backfillMissingRates(deps)).toEqual({ candidates: 1, filled: 0 });
  });
});
