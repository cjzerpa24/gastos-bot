import { addDays } from "../../domain/dates";
import {
  DEFAULT_RATE_SUSPICIOUS_PCT,
  isSuspiciousRate,
  type MarketQuote,
} from "../../domain/market-rates";
import type { MarketRatesRepo } from "../ports";

/** Where the daily market rates come from (MontosVE in production, a fake in tests). */
export interface MarketRateSource {
  fetchLatest(): Promise<MarketQuote[]>;
}

/**
 * How far back a BCV/P2P rate still counts for a day. The BCV publishes on business days only
 * (Friday's publication is Monday's rate), so a weekend or a holiday uses the last one.
 */
export const MARKET_LOOKBACK_DAYS = 4;

/** How far back the sanity check looks for the previous rate of a market and pair. */
export const SANITY_LOOKBACK_DAYS = 30;

export interface DiscardedQuote {
  quote: MarketQuote;
  previousMilli: number;
}

/**
 * Fetches the latest rates and stores them. A rate that moved more than `suspiciousPct` % from
 * the previous one of the same market and pair is not stored (PLAN 8.5); the first one is.
 */
export async function refreshMarketRates(
  repo: MarketRatesRepo,
  source: MarketRateSource,
  suspiciousPct: number = DEFAULT_RATE_SUSPICIOUS_PCT,
): Promise<{ saved: number; discarded: DiscardedQuote[] }> {
  const quotes = [...(await source.fetchLatest())].sort((a, b) =>
    a.rateDate.localeCompare(b.rateDate),
  );
  if (quotes.length === 0) return { saved: 0, discarded: [] };
  const first = quotes[0]?.rateDate ?? "";
  const last = quotes[quotes.length - 1]?.rateDate ?? "";
  // One query for the history; then the latest known rate per market/pair, kept up to date.
  const latest = new Map<string, MarketQuote>();
  const key = (q: MarketQuote) => `${q.market}|${q.pair}`;
  const history = await repo.listBetween(addDays(first, -SANITY_LOOKBACK_DAYS), last);
  for (const h of [...history].reverse()) latest.set(key(h), h); // oldest → newest

  let saved = 0;
  const discarded: DiscardedQuote[] = [];
  for (const q of quotes) {
    const prev = latest.get(key(q));
    // Compare with the latest rate up to that date (a stored rate of a later day is ignored).
    if (
      prev &&
      prev.rateDate <= q.rateDate &&
      isSuspiciousRate(prev.rateMilli, q.rateMilli, suspiciousPct)
    ) {
      discarded.push({ quote: q, previousMilli: prev.rateMilli });
      continue;
    }
    await repo.upsert(q);
    saved++;
    if (!prev || prev.rateDate <= q.rateDate) latest.set(key(q), q);
  }
  return { saved, discarded };
}

export interface MarketSnapshot {
  date: string;
  bcvUsd: MarketQuote | null;
  bcvEur: MarketQuote | null;
  usdt: MarketQuote | null;
}

/** The rates in force on `date` (each the latest within MARKET_LOOKBACK_DAYS). */
export async function marketSnapshot(repo: MarketRatesRepo, date: string): Promise<MarketSnapshot> {
  const from = addDays(date, -MARKET_LOOKBACK_DAYS);
  const [bcvUsd, bcvEur, usdt] = await Promise.all([
    repo.latestBetween("bcv", "USD/VES", from, date),
    repo.latestBetween("bcv", "EUR/VES", from, date),
    repo.latestBetween("binance_p2p", "USDT/VES", from, date),
  ]);
  return { date, bcvUsd, bcvEur, usdt };
}

export interface MarketDay {
  date: string;
  bcvUsd: number | null;
  bcvEur: number | null;
  usdt: number | null;
}

/** One row per stored day, newest first (rate_milli values). */
export async function marketHistory(
  repo: MarketRatesRepo,
  from: string,
  to: string,
): Promise<MarketDay[]> {
  const days = new Map<string, MarketDay>();
  for (const q of await repo.listBetween(from, to)) {
    const day = days.get(q.rateDate) ?? {
      date: q.rateDate,
      bcvUsd: null,
      bcvEur: null,
      usdt: null,
    };
    if (q.pair === "USD/VES") day.bcvUsd = q.rateMilli;
    else if (q.pair === "EUR/VES") day.bcvEur = q.rateMilli;
    else day.usdt = q.rateMilli;
    days.set(q.rateDate, day);
  }
  return [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
}
