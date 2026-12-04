import { todayCaracas } from "./dates";
import { err, ok, type Result } from "./result";

/**
 * Daily market reference rates (PLAN 6.2), shared by every user: BCV USD/VES and EUR/VES, and
 * the Binance P2P USDT/VES price. Rates are VES per unit × 1000, like `rate_milli`.
 */

export type Market = "bcv" | "binance_p2p";
export type MarketPair = "USD/VES" | "EUR/VES" | "USDT/VES";

export interface MarketQuote {
  market: Market;
  pair: MarketPair;
  /** BCV: the effective date ("fecha valor"). P2P: the Caracas day of the sample. */
  rateDate: string;
  rateMilli: number;
  /** Provider timestamp, ISO UTC. The newest sample of a day wins. */
  sourceUpdatedAt: string;
}

const WANTED: readonly (readonly [Market, MarketPair])[] = [
  ["bcv", "USD/VES"],
  ["bcv", "EUR/VES"],
  ["binance_p2p", "USDT/VES"],
];

/** Sanity bound: VES per unit (rejects garbage, not real devaluations). */
const MAX_RATE = 1_000_000_000;

function quoteOf(item: unknown): MarketQuote | null {
  if (item === null || typeof item !== "object") return null;
  const o = item as Record<string, unknown>;
  const wanted = WANTED.find(([m, p]) => m === o.market && p === o.currency_pair);
  if (!wanted) return null;
  const [market, pair] = wanted;
  if (o.stale === true) return null;
  // P2P: only the "buy" side (what it costs to buy USDT with bolívares).
  if (o.trade_type !== undefined && o.trade_type !== "buy") return null;
  if (typeof o.rate !== "number" || !Number.isFinite(o.rate)) return null;
  const rateMilli = Math.round(o.rate * 1000);
  if (rateMilli <= 0 || o.rate > MAX_RATE) return null;
  if (typeof o.updated_at !== "string") return null;
  const updated = new Date(o.updated_at);
  if (Number.isNaN(updated.getTime())) return null;

  let rateDate: string;
  if (market === "bcv") {
    if (typeof o.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.date)) return null;
    rateDate = o.date;
  } else {
    rateDate = todayCaracas(updated);
  }
  return { market, pair, rateDate, rateMilli, sourceUpdatedAt: updated.toISOString() };
}

/** Parses MontosVE `GET /v1/fx/rates` (https://montosve.com/docs/api). */
export function parseMontosveRates(body: unknown): Result<MarketQuote[], "invalid_payload"> {
  if (body === null || typeof body !== "object") return err("invalid_payload");
  const data = (body as Record<string, unknown>).data;
  if (!Array.isArray(data)) return err("invalid_payload");
  const quotes: MarketQuote[] = [];
  for (const item of data) {
    const q = quoteOf(item);
    if (q) quotes.push(q);
  }
  return ok(quotes);
}

/** Dollars per euro from the two BCV rates, 4 decimals with a comma: `1,0860`. */
export function formatEurUsd(eurMilli: number, usdMilli: number): string {
  const tenThousandths = Math.round((eurMilli * 10_000) / usdMilli);
  const int = Math.floor(tenThousandths / 10_000);
  return `${String(int)},${String(tenThousandths % 10_000).padStart(4, "0")}`;
}

/** Default `RATE_SUSPICIOUS_PCT`: a daily move larger than this is treated as a data error. */
export const DEFAULT_RATE_SUSPICIOUS_PCT = 25;

/**
 * True when `nextMilli` moved more than `pct` % from `prevMilli` (PLAN 8.5). Integer math:
 * |next − prev| × 100 > prev × pct.
 */
export function isSuspiciousRate(prevMilli: number, nextMilli: number, pct: number): boolean {
  return Math.abs(nextMilli - prevMilli) * 100 > prevMilli * pct;
}
