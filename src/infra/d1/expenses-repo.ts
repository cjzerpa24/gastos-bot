import type { ExpenseRecord, ExpensesRepo, NewExpense, RateFill } from "../../app/ports";
import type { RateSource } from "../../app/rates/resolve-rate";
import type { ExpenseFilter } from "../../domain/expense-filter";
import { toSqlTime } from "./sql-time";

export interface ExpenseRow {
  id: number;
  user_seq: number;
  user_id: number;
  spent_on: string;
  description: string;
  category: string;
  currency: "USD" | "VES";
  amount_cents: number;
  rate_milli: number | null;
  amount_usd_cents: number | null;
  amount_ves_cents: number | null;
  payment_method: string;
  status: ExpenseRecord["status"];
  note: string | null;
  created_at: string;
  rate_source: RateSource | null;
  recurring_id: number | null;
}

export const toRecord = (r: ExpenseRow): ExpenseRecord => ({
  id: r.id,
  number: r.user_seq,
  userId: r.user_id,
  spentOn: r.spent_on,
  description: r.description,
  category: r.category,
  currency: r.currency,
  amountCents: r.amount_cents,
  rateMilli: r.rate_milli,
  amountUsdCents: r.amount_usd_cents,
  amountVesCents: r.amount_ves_cents,
  paymentMethod: r.payment_method,
  status: r.status,
  note: r.note,
  createdAt: r.created_at,
  rateSource: r.rate_source ?? null,
  recurringId: r.recurring_id ?? null,
});

export class D1ExpensesRepo implements ExpensesRepo {
  constructor(private readonly db: D1Database) {}

  async create(e: NewExpense): Promise<ExpenseRecord> {
    // A D1 batch runs as one transaction: take the user's next number and insert atomically.
    const bump = this.db
      .prepare("UPDATE users SET expense_seq = expense_seq + 1 WHERE id = ?1")
      .bind(e.userId);
    const insert = this.db
      .prepare(
        `INSERT INTO expenses (user_id, spent_on, description, category, currency, amount_cents,
           rate_milli, amount_usd_cents, amount_ves_cents, payment_method, status, note, created_at,
           user_seq, rate_source, recurring_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, COALESCE(?13, datetime('now')),
           (SELECT expense_seq FROM users WHERE id = ?1), ?14, ?15)
         RETURNING *`,
      )
      .bind(
        e.userId,
        e.spentOn,
        e.description,
        e.category,
        e.currency,
        e.amountCents,
        e.rateMilli,
        e.amountUsdCents,
        e.amountVesCents,
        e.paymentMethod,
        e.status,
        e.note,
        e.createdAt ? toSqlTime(e.createdAt) : null,
        e.rateMilli === null ? null : (e.rateSource ?? null),
        e.recurringId ?? null,
      );
    const [, inserted] = await this.db.batch<ExpenseRow>([bump, insert]);
    const row = inserted?.results[0];
    if (!row) throw new Error("insert expense returned no row");
    return toRecord(row);
  }

  async findByNumber(userId: number, number: number): Promise<ExpenseRecord | null> {
    const row = await this.db
      .prepare("SELECT * FROM expenses WHERE user_id = ?1 AND user_seq = ?2")
      .bind(userId, number)
      .first<ExpenseRow>();
    return row ? toRecord(row) : null;
  }

  async listBetween(userId: number, start: string, end: string): Promise<ExpenseRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM expenses WHERE user_id = ?1 AND spent_on >= ?2 AND spent_on < ?3
         ORDER BY spent_on ASC, id ASC`,
      )
      .bind(userId, start, end)
      .all<ExpenseRow>();
    return results.map(toRecord);
  }

  async latest(userId: number, limit: number): Promise<ExpenseRecord[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM expenses WHERE user_id = ?1 ORDER BY id DESC LIMIT ?2")
      .bind(userId, limit)
      .all<ExpenseRow>();
    return results.map(toRecord);
  }

  async updateStatus(
    userId: number,
    number: number,
    status: ExpenseRecord["status"],
  ): Promise<boolean> {
    const res = await this.db
      .prepare("UPDATE expenses SET status = ?3 WHERE user_id = ?1 AND user_seq = ?2")
      .bind(userId, number, status)
      .run();
    return res.meta.changes > 0;
  }

  async search(
    userId: number,
    f: ExpenseFilter,
    limit: number,
    offset: number,
  ): Promise<{ rows: ExpenseRecord[]; total: number; sumUsdCents: number }> {
    // Only fixed SQL fragments are concatenated; every value is a bound parameter.
    const where = ["user_id = ?", "spent_on >= ?", "spent_on <= ?"];
    const binds: (string | number)[] = [userId, f.from, f.to];
    const add = (sql: string, v: string | number | null) => {
      if (v === null) return;
      where.push(sql);
      binds.push(v);
    };
    add("category = ?", f.category);
    add("payment_method = ?", f.method);
    add("status = ?", f.status);
    add("amount_usd_cents >= ?", f.minUsdCents);
    add("amount_usd_cents <= ?", f.maxUsdCents);
    const cond = where.join(" AND ");
    const [page, agg] = await this.db.batch([
      this.db
        .prepare(
          `SELECT * FROM expenses WHERE ${cond} ORDER BY spent_on DESC, user_seq DESC LIMIT ? OFFSET ?`,
        )
        .bind(...binds, limit, offset),
      this.db
        .prepare(
          `SELECT COUNT(*) AS total,
             COALESCE(SUM(CASE WHEN status != 'Anulado' THEN amount_usd_cents END), 0) AS sum_usd
           FROM expenses WHERE ${cond}`,
        )
        .bind(...binds),
    ]);
    const rows = (page?.results ?? []) as ExpenseRow[];
    const a = (agg?.results[0] ?? { total: 0, sum_usd: 0 }) as { total: number; sum_usd: number };
    return { rows: rows.map(toRecord), total: a.total, sumUsdCents: a.sum_usd };
  }

  async usedNames(userId: number): Promise<{ categories: string[]; methods: string[] }> {
    const [c, m] = await this.db.batch<{ v: string }>([
      this.db
        .prepare("SELECT DISTINCT category AS v FROM expenses WHERE user_id = ?1 ORDER BY v")
        .bind(userId),
      this.db
        .prepare("SELECT DISTINCT payment_method AS v FROM expenses WHERE user_id = ?1 ORDER BY v")
        .bind(userId),
    ]);
    return {
      categories: (c?.results ?? []).map((r) => r.v),
      methods: (m?.results ?? []).map((r) => r.v),
    };
  }

  async listMissingRate(userId: number, date: string): Promise<ExpenseRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM expenses WHERE user_id = ?1 AND spent_on = ?2 AND rate_milli IS NULL
         ORDER BY id ASC`,
      )
      .bind(userId, date)
      .all<ExpenseRow>();
    return results.map(toRecord);
  }

  async fillRate(userId: number, id: number, fill: RateFill): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE expenses SET rate_milli = ?3, amount_usd_cents = ?4, amount_ves_cents = ?5,
           rate_source = ?6
         WHERE user_id = ?1 AND id = ?2 AND rate_milli IS NULL`,
      )
      .bind(
        userId,
        id,
        fill.rateMilli,
        fill.amountUsdCents,
        fill.amountVesCents,
        fill.rateSource ?? null,
      )
      .run();
    return res.meta.changes > 0;
  }

  async delete(userId: number, number: number): Promise<boolean> {
    const res = await this.db
      .prepare("DELETE FROM expenses WHERE user_id = ?1 AND user_seq = ?2")
      .bind(userId, number)
      .run();
    return res.meta.changes > 0;
  }
}
