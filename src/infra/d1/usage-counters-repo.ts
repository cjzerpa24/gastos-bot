import type { UsageCountersRepo } from "../../app/ports";

export class D1UsageCountersRepo implements UsageCountersRepo {
  constructor(private readonly db: D1Database) {}

  async tryIncrement(userId: number, kind: string, day: string, limit: number): Promise<boolean> {
    if (limit <= 0) return false;
    const row = await this.db
      .prepare(
        `INSERT INTO usage_counters (user_id, kind, day, count) VALUES (?1, ?2, ?3, 1)
         ON CONFLICT (user_id, kind, day) DO UPDATE SET count = count + 1
           WHERE usage_counters.count < ?4
         RETURNING count`,
      )
      .bind(userId, kind, day, limit)
      .first<{ count: number }>();
    return row !== null;
  }

  async deleteBefore(day: string): Promise<number> {
    const res = await this.db.prepare("DELETE FROM usage_counters WHERE day < ?1").bind(day).run();
    return res.meta.changes;
  }
}
