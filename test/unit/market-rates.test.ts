import { describe, expect, it } from "vitest";
import {
  formatEurUsd,
  isSuspiciousRate,
  parseMontosveRates,
  type MarketQuote,
} from "../../src/domain/market-rates";
import sample from "../fixtures/montosve-rates.json";

describe("parseMontosveRates", () => {
  it("keeps BCV USD/EUR and Binance P2P USDT, as integer milli-rates", () => {
    const r = parseMontosveRates(sample);
    expect(r).toEqual({
      ok: true,
      value: [
        {
          market: "bcv",
          pair: "USD/VES",
          rateDate: "2026-12-03", // the BCV effective date, not the publication day
          rateMilli: 934295,
          sourceUpdatedAt: "2026-12-02T21:00:09.000Z",
        },
        {
          market: "bcv",
          pair: "EUR/VES",
          rateDate: "2026-12-03",
          rateMilli: 1014664,
          sourceUpdatedAt: "2026-12-02T21:00:09.000Z",
        },
        {
          market: "binance_p2p",
          pair: "USDT/VES",
          // P2P has no date: the Caracas day of the sample (21:50 -04:00 on 2 Dec).
          rateDate: "2026-12-02",
          rateMilli: 1079803,
          sourceUpdatedAt: "2026-12-03T01:50:04.000Z",
        },
      ] satisfies MarketQuote[],
    });
  });

  it("skips stale, sell-side, unknown and malformed entries", () => {
    const base = {
      market: "bcv",
      type: "reference",
      currency_pair: "USD/VES",
      rate: 100.5,
      date: "2026-12-03",
      updated_at: "2026-12-02T17:00:09-04:00",
    };
    const r = parseMontosveRates({
      data: [
        { ...base, stale: true },
        { ...base, market: "binance_p2p", currency_pair: "USDT/VES", trade_type: "sell" },
        { ...base, market: "bybit_p2p", currency_pair: "USDT/VES" },
        { ...base, currency_pair: "CNY/VES" },
        { ...base, rate: 0 },
        { ...base, rate: "100" },
        { ...base, date: "03/12/2026" },
        { ...base, updated_at: "ayer" },
        null,
        { ...base, rate: 100.5004 },
      ],
      meta: {},
    });
    expect(r).toEqual({
      ok: true,
      value: [expect.objectContaining({ market: "bcv", pair: "USD/VES", rateMilli: 100500 })],
    });
  });

  it("rejects a payload without a data array", () => {
    expect(parseMontosveRates(null)).toEqual({ ok: false, error: "invalid_payload" });
    expect(parseMontosveRates({ data: {} })).toEqual({ ok: false, error: "invalid_payload" });
    expect(parseMontosveRates("x")).toEqual({ ok: false, error: "invalid_payload" });
  });
});

describe("formatEurUsd", () => {
  it("returns how many dollars one euro buys, with 4 decimals", () => {
    expect(formatEurUsd(1014664, 934295)).toBe("1,0860");
    expect(formatEurUsd(1000000, 1000000)).toBe("1,0000");
    expect(formatEurUsd(500000, 1000000)).toBe("0,5000");
  });
});

describe("isSuspiciousRate", () => {
  it("flags moves larger than the threshold, either way", () => {
    expect(isSuspiciousRate(1_000_000, 1_250_000, 25)).toBe(false);
    expect(isSuspiciousRate(1_000_000, 1_250_001, 25)).toBe(true);
    expect(isSuspiciousRate(1_000_000, 750_000, 25)).toBe(false);
    expect(isSuspiciousRate(1_000_000, 100_000, 25)).toBe(true);
    expect(isSuspiciousRate(934_295, 9_342_950, 25)).toBe(true);
  });
});
