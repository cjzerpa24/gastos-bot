import type { AuthAttemptsRepo } from "../../app/ports";
import { fromSqlTime, toSqlTime } from "./sql-time";

export class D1AuthAttemptsRepo implements AuthAttemptsRepo {
  constructor(private readonly db: D1Database) {}

  async record(key: string, success: boolean, now: Date) {
    await this.db
      .prepare("INSERT INTO auth_attempts (key, attempted_at, success) VALUES (?1, ?2, ?3)")
      .bind(key, toSqlTime(now), success ? 1 : 0)
      .run();
  }

  async recentFailures(key: string, since: Date): Promise<Date[]> {
    const { results } = await this.db
      .prepare(
        `SELECT attempted_at FROM auth_attempts
         WHERE key = ?1 AND success = 0 AND attempted_at > ?2
           AND attempted_at > COALESCE(
             (SELECT MAX(attempted_at) FROM auth_attempts WHERE key = ?1 AND success = 1), '')
         ORDER BY attempted_at ASC LIMIT 100`,
      )
      .bind(key, toSqlTime(since))
      .all<{ attempted_at: string }>();
    return results.map((r) => fromSqlTime(r.attempted_at));
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const res = await this.db
      .prepare("DELETE FROM auth_attempts WHERE attempted_at < ?1")
      .bind(toSqlTime(cutoff))
      .run();
    return res.meta.changes;
  }
}
