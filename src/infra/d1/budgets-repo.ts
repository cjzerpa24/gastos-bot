import type { BudgetRecord, BudgetsRepo } from "../../app/ports";

export interface BudgetRow {
  user_id: number;
  category: string;
  amount_usd_cents: number;
}

export const toRecord = (r: BudgetRow): BudgetRecord => ({
  userId: r.user_id,
  category: r.category,
  amountUsdCents: r.amount_usd_cents,
});

export class D1BudgetsRepo implements BudgetsRepo {
  constructor(private readonly db: D1Database) {}

  async list(userId: number): Promise<BudgetRecord[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM budgets WHERE user_id = ?1 ORDER BY category")
      .bind(userId)
      .all<BudgetRow>();
    return results.map(toRecord);
  }

  async get(userId: number, category: string): Promise<BudgetRecord | null> {
    const row = await this.db
      .prepare("SELECT * FROM budgets WHERE user_id = ?1 AND category = ?2")
      .bind(userId, category)
      .first<BudgetRow>();
    return row ? toRecord(row) : null;
  }

  async upsert(b: BudgetRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO budgets (user_id, category, amount_usd_cents) VALUES (?1, ?2, ?3)
         ON CONFLICT (user_id, category) DO UPDATE
           SET amount_usd_cents = excluded.amount_usd_cents, updated_at = datetime('now')`,
      )
      .bind(b.userId, b.category, b.amountUsdCents)
      .run();
  }

  async delete(userId: number, category: string): Promise<boolean> {
    const r = await this.db
      .prepare("DELETE FROM budgets WHERE user_id = ?1 AND category = ?2")
      .bind(userId, category)
      .run();
    return r.meta.changes > 0;
  }
}
