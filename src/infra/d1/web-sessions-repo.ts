import type { WebSessionsRepo } from "../../app/ports";
import { toSqlTime } from "./sql-time";

export class D1WebSessionsRepo implements WebSessionsRepo {
  constructor(private readonly db: D1Database) {}

  async create(s: { tokenHash: string; userId: number; expiresAt: Date }): Promise<void> {
    await this.db
      .prepare("INSERT INTO web_sessions (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)")
      .bind(s.tokenHash, s.userId, toSqlTime(s.expiresAt))
      .run();
  }

  async findActive(tokenHash: string, now: Date): Promise<{ userId: number } | null> {
    const row = await this.db
      .prepare(
        `SELECT user_id FROM web_sessions
         WHERE token_hash = ?1 AND revoked_at IS NULL AND expires_at > ?2`,
      )
      .bind(tokenHash, toSqlTime(now))
      .first<{ user_id: number }>();
    return row ? { userId: row.user_id } : null;
  }

  async revoke(tokenHash: string, now: Date): Promise<void> {
    await this.db
      .prepare(
        "UPDATE web_sessions SET revoked_at = ?2 WHERE token_hash = ?1 AND revoked_at IS NULL",
      )
      .bind(tokenHash, toSqlTime(now))
      .run();
  }

  async revokeAllForUser(userId: number, now: Date): Promise<number> {
    const res = await this.db
      .prepare("UPDATE web_sessions SET revoked_at = ?2 WHERE user_id = ?1 AND revoked_at IS NULL")
      .bind(userId, toSqlTime(now))
      .run();
    return res.meta.changes;
  }

  async deleteExpired(now: Date): Promise<number> {
    const res = await this.db
      .prepare("DELETE FROM web_sessions WHERE expires_at <= ?1 OR revoked_at IS NOT NULL")
      .bind(toSqlTime(now))
      .run();
    return res.meta.changes;
  }
}
