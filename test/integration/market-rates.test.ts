import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  marketHistory,
  marketSnapshot,
  refreshMarketRates,
  type MarketRateSource,
} from "../../src/app/rates/market-rates";
import { pickRate, resolveRate } from "../../src/app/rates/resolve-rate";
import { setRate } from "../../src/app/rates/set-rate";
import type { MarketQuote } from "../../src/domain/market-rates";
import { D1MarketRatesRepo } from "../../src/infra/d1/market-rates-repo";
import { D1RatesRepo } from "../../src/infra/d1/rates-repo";
import { marketSourceFromEnv, montosveSource } from "../../src/infra/montosve";
import sample from "../fixtures/montosve-rates.json";
import { insertUser } from "../helpers";

const market = new D1MarketRatesRepo(env.DB);
const rates = new D1RatesRepo(env.DB);

// Each test uses its own year so the shared table never mixes cases.
const q = (over: Partial<MarketQuote>): MarketQuote => ({
  market: "bcv",
  pair: "USD/VES",
  rateDate: "2031-01-05",
  rateMilli: 900_000,
  sourceUpdatedAt: "2031-01-04T21:00:00.000Z",
  ...over,
});

const source = (quotes: MarketQuote[]): MarketRateSource => ({
  fetchLatest: () => Promise.resolve(quotes),
});

describe("market rates repo", () => {
  it("upserts one row per day, market and pair; the newest sample wins", async () => {
    await market.upsert(q({ market: "binance_p2p", pair: "USDT/VES", rateMilli: 1_000_000 }));
    await market.upsert(
      q({
        market: "binance_p2p",
        pair: "USDT/VES",
        rateMilli: 1_010_000,
        sourceUpdatedAt: "2031-01-05T01:00:00.000Z",
      }),
    );
    // An older sample arriving late does not overwrite the newer one.
    await market.upsert(
      q({
        market: "binance_p2p",
        pair: "USDT/VES",
        rateMilli: 990_000,
        sourceUpdatedAt: "2031-01-04T10:00:00.000Z",
      }),
    );
    const rows = await market.listBetween("2031-01-01", "2031-01-31");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.rateMilli).toBe(1_010_000);
  });

  it("finds the latest rate of a market within a range", async () => {
    await market.upsert(q({ rateDate: "2032-03-02", rateMilli: 800_000 }));
    await market.upsert(q({ rateDate: "2032-03-04", rateMilli: 810_000 }));
    expect(
      (await market.latestBetween("bcv", "USD/VES", "2032-03-01", "2032-03-05"))?.rateMilli,
    ).toBe(810_000);
    expect(
      (await market.latestBetween("bcv", "USD/VES", "2032-03-01", "2032-03-03"))?.rateMilli,
    ).toBe(800_000);
    expect(await market.latestBetween("bcv", "EUR/VES", "2032-03-01", "2032-03-05")).toBeNull();
  });
});

describe("refreshMarketRates / snapshot / history", () => {
  it("stores what the source returns and builds the day's snapshot", async () => {
    const saved = await refreshMarketRates(
      market,
      source([
        q({ rateDate: "2033-06-10", rateMilli: 934_295 }),
        q({ rateDate: "2033-06-10", pair: "EUR/VES", rateMilli: 1_014_664 }),
        q({
          rateDate: "2033-06-09",
          market: "binance_p2p",
          pair: "USDT/VES",
          rateMilli: 1_079_803,
        }),
      ]),
    );
    expect(saved).toEqual({ saved: 3, discarded: [] });
    // A Saturday with no BCV publication still sees the latest BCV within 4 days.
    const snap = await marketSnapshot(market, "2033-06-11");
    expect(snap).toEqual({
      date: "2033-06-11",
      bcvUsd: expect.objectContaining({ rateMilli: 934_295, rateDate: "2033-06-10" }),
      bcvEur: expect.objectContaining({ rateMilli: 1_014_664 }),
      usdt: expect.objectContaining({ rateMilli: 1_079_803, rateDate: "2033-06-09" }),
    });
    expect(await marketSnapshot(market, "2033-06-20")).toEqual({
      date: "2033-06-20",
      bcvUsd: null,
      bcvEur: null,
      usdt: null,
    });
  });

  it("lists daily history, newest first", async () => {
    await refreshMarketRates(
      market,
      source([
        q({ rateDate: "2034-02-01", rateMilli: 700_000 }),
        q({ rateDate: "2034-02-02", rateMilli: 710_000 }),
        q({ rateDate: "2034-02-02", pair: "EUR/VES", rateMilli: 770_000 }),
        q({ rateDate: "2034-02-02", market: "binance_p2p", pair: "USDT/VES", rateMilli: 800_000 }),
      ]),
    );
    expect(await marketHistory(market, "2034-01-30", "2034-02-02")).toEqual([
      { date: "2034-02-02", bcvUsd: 710_000, bcvEur: 770_000, usdt: 800_000 },
      { date: "2034-02-01", bcvUsd: 700_000, bcvEur: null, usdt: null },
    ]);
  });
});

describe("resolveRate with the BCV rate", () => {
  it("own rate of the day > BCV (≤4 days back) > own recent rate > none", async () => {
    const u = await insertUser();
    await market.upsert(q({ rateDate: "2035-05-10", rateMilli: 950_000 }));
    await setRate(rates, u.id, "2035-05-11", 960_000);
    await setRate(rates, u.id, "2035-05-12", 970_000);

    const r = (d: string, explicit: number | null = null) =>
      resolveRate(rates, u.id, d, explicit, market);
    expect(await r("2035-05-12", 1_000_000)).toMatchObject({ source: "explicit" });
    expect(await r("2035-05-12")).toEqual({
      rateMilli: 970_000,
      source: "exact",
      rateDate: "2035-05-12",
    });
    // No own rate on the 13th: BCV of the 10th (within 4 days) beats own rate of the 12th.
    expect(await r("2035-05-13")).toEqual({
      rateMilli: 950_000,
      source: "bcv",
      rateDate: "2035-05-10",
    });
    // 15th: BCV is 5 days old; the own rate of the 12th (3 days back) is used.
    expect(await r("2035-05-15")).toEqual({
      rateMilli: 970_000,
      source: "recent",
      rateDate: "2035-05-12",
    });
    // Without the market repo the old behaviour is unchanged.
    expect(await resolveRate(rates, u.id, "2035-05-13", null)).toMatchObject({
      source: "recent",
    });
  });

  it("pickRate orders bcv between exact and recent", () => {
    const bcv = { rateDate: "2035-01-01", rateMilli: 1 };
    const recent = { rateDate: "2035-01-01", rateMilli: 2 };
    expect(
      pickRate({ spentOn: "2035-01-02", explicit: null, exact: null, bcv, recent })?.source,
    ).toBe("bcv");
  });
});

describe("montosveSource", () => {
  it("calls /v1/fx/rates with the API key header and parses the response", async () => {
    const calls: { url: string; key: string | null }[] = [];
    const fake = (url: string, init?: RequestInit) => {
      calls.push({ url, key: new Headers(init?.headers).get("x-api-key") });
      return Promise.resolve(Response.json(sample));
    };
    const quotes = await montosveSource("k-123", fake).fetchLatest();
    expect(calls).toEqual([
      { url: "https://api.montosve.com/v1/fx/rates?trade_type=buy", key: "k-123" },
    ]);
    expect(quotes.map((x) => x.pair)).toEqual(["USD/VES", "EUR/VES", "USDT/VES"]);
  });

  it("throws on HTTP errors and bad payloads without leaking the key", async () => {
    const status = (s: number) => () => Promise.resolve(new Response("{}", { status: s }));
    await expect(montosveSource("secret-key", status(429)).fetchLatest()).rejects.toThrow(
      "montosve_http_429",
    );
    await expect(
      montosveSource("secret-key", () => Promise.resolve(Response.json({ nope: 1 }))).fetchLatest(),
    ).rejects.toThrow("montosve_invalid_payload");
    const e: unknown = await montosveSource("secret-key", status(500))
      .fetchLatest()
      .catch((x: unknown) => x);
    expect(String(e)).toContain("montosve_http_500");
    expect(String(e)).not.toContain("secret-key");
  });
});

describe("marketSourceFromEnv", () => {
  it("is null without the secret, so the job does nothing", () => {
    expect(marketSourceFromEnv({ ...env, MONTOSVE_API_KEY: undefined })).toBeNull();
    expect(marketSourceFromEnv({ ...env, MONTOSVE_API_KEY: "k" })).not.toBeNull();
  });
});

describe("rate sanity check (PLAN 8.5)", () => {
  it("stores the first rate and normal moves; discards a ×10 jump", async () => {
    const first = await refreshMarketRates(
      market,
      source([q({ rateDate: "2035-03-02", rateMilli: 934_295 })]),
    );
    expect(first).toEqual({ saved: 1, discarded: [] });

    const normal = await refreshMarketRates(
      market,
      source([q({ rateDate: "2035-03-03", rateMilli: 950_000 })]),
    );
    expect(normal.saved).toBe(1);

    const jump = await refreshMarketRates(
      market,
      source([
        q({ rateDate: "2035-03-04", rateMilli: 9_500_000 }),
        q({ rateDate: "2035-03-04", pair: "EUR/VES", rateMilli: 1_030_000 }), // no history: saved
      ]),
    );
    expect(jump.saved).toBe(1);
    expect(jump.discarded).toEqual([
      { quote: expect.objectContaining({ rateMilli: 9_500_000 }), previousMilli: 950_000 },
    ]);
    expect(await market.latestBetween("bcv", "USD/VES", "2035-03-01", "2035-03-10")).toMatchObject({
      rateDate: "2035-03-03",
      rateMilli: 950_000,
    });
  });

  it("the threshold is configurable", async () => {
    await refreshMarketRates(market, source([q({ rateDate: "2036-04-01", rateMilli: 1_000_000 })]));
    const r = await refreshMarketRates(
      market,
      source([q({ rateDate: "2036-04-02", rateMilli: 1_100_000 })]),
      5,
    );
    expect(r.discarded).toHaveLength(1);
  });
});
