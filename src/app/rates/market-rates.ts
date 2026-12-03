import { addDays } from "../../domain/dates";
import type { MarketQuote } from "../../domain/market-rates";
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

/** Fetches the latest rates and stores them. Returns how many were saved. */
export async function refreshMarketRates(
  repo: MarketRatesRepo,
  source: MarketRateSource,
): Promise<number> {
  const quotes = await source.fetchLatest();
  for (const q of quotes) await repo.upsert(q);
  return quotes.length;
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
