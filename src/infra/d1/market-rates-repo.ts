import type { MarketRatesRepo } from "../../app/ports";
import type { Market, MarketPair, MarketQuote } from "../../domain/market-rates";

interface Row {
  rate_date: string;
  market: Market;
  pair: MarketPair;
  rate_milli: number;
  source_updated_at: string;
}

const toQuote = (r: Row): MarketQuote => ({
  market: r.market,
  pair: r.pair,
  rateDate: r.rate_date,
  rateMilli: r.rate_milli,
  sourceUpdatedAt: r.source_updated_at,
});

const COLUMNS = "rate_date, market, pair, rate_milli, source_updated_at";

/** Market reference rates are public data shared by all users, so there is no user_id. */
export class D1MarketRatesRepo implements MarketRatesRepo {
  constructor(private readonly db: D1Database) {}

  async upsert(q: MarketQuote): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO market_rates (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (rate_date, market, pair) DO UPDATE SET
           rate_milli = excluded.rate_milli,
           source_updated_at = excluded.source_updated_at,
           fetched_at = datetime('now')
         WHERE excluded.source_updated_at >= market_rates.source_updated_at`,
      )
      .bind(q.rateDate, q.market, q.pair, q.rateMilli, q.sourceUpdatedAt)
      .run();
  }

  async latestBetween(
    market: Market,
    pair: MarketPair,
    from: string,
    to: string,
  ): Promise<MarketQuote | null> {
    const row = await this.db
      .prepare(
        `SELECT ${COLUMNS} FROM market_rates
         WHERE market = ?1 AND pair = ?2 AND rate_date BETWEEN ?3 AND ?4
         ORDER BY rate_date DESC LIMIT 1`,
      )
      .bind(market, pair, from, to)
      .first<Row>();
    return row ? toQuote(row) : null;
  }

  async listBetween(from: string, to: string): Promise<MarketQuote[]> {
    const { results } = await this.db
      .prepare(
        `SELECT ${COLUMNS} FROM market_rates WHERE rate_date BETWEEN ?1 AND ?2
         ORDER BY rate_date DESC, market, pair`,
      )
      .bind(from, to)
      .all<Row>();
    return results.map(toQuote);
  }
}
