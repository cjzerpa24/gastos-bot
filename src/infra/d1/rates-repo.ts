import type { RateRecord, RatesRepo } from "../../app/ports";

export interface RateRow {
  user_id: number;
  rate_date: string;
  rate_milli: number;
  source: string;
}

export const toRecord = (r: RateRow): RateRecord => ({
  userId: r.user_id,
  rateDate: r.rate_date,
  rateMilli: r.rate_milli,
  source: r.source,
});

export class D1RatesRepo implements RatesRepo {
  constructor(private readonly db: D1Database) {}

  async upsert(r: RateRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO rates (user_id, rate_date, rate_milli, source) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (user_id, rate_date) DO UPDATE SET rate_milli = excluded.rate_milli, source = excluded.source`,
      )
      .bind(r.userId, r.rateDate, r.rateMilli, r.source)
      .run();
  }

  async get(userId: number, date: string): Promise<RateRecord | null> {
    const row = await this.db
      .prepare("SELECT * FROM rates WHERE user_id = ?1 AND rate_date = ?2")
      .bind(userId, date)
      .first<RateRow>();
    return row ? toRecord(row) : null;
  }

  async latestBetween(userId: number, from: string, to: string): Promise<RateRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT * FROM rates WHERE user_id = ?1 AND rate_date >= ?2 AND rate_date <= ?3
         ORDER BY rate_date DESC LIMIT 1`,
      )
      .bind(userId, from, to)
      .first<RateRow>();
    return row ? toRecord(row) : null;
  }

  async latestOnOrBefore(userId: number, date: string): Promise<RateRecord | null> {
    const row = await this.db
      .prepare(
        "SELECT * FROM rates WHERE user_id = ?1 AND rate_date <= ?2 ORDER BY rate_date DESC LIMIT 1",
      )
      .bind(userId, date)
      .first<RateRow>();
    return row ? toRecord(row) : null;
  }
}
