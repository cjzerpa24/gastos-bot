import type { SessionRecord, SessionsRepo } from "../../app/ports";
import { toSqlTime } from "./sql-time";

interface SessionRow {
  id: string;
  user_id: number;
  telegram_user_id: number;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
}

const toRecord = (r: SessionRow): SessionRecord => ({
  id: r.id,
  userId: r.user_id,
  telegramUserId: r.telegram_user_id,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  revokedAt: r.revoked_at,
});

export class D1SessionsRepo implements SessionsRepo {
  constructor(private readonly db: D1Database) {}

  async create(s: { id: string; userId: number; telegramUserId: number; expiresAt: Date }) {
    await this.db
      .prepare(
        "INSERT INTO sessions (id, user_id, telegram_user_id, expires_at) VALUES (?1, ?2, ?3, ?4)",
      )
      .bind(s.id, s.userId, s.telegramUserId, toSqlTime(s.expiresAt))
      .run();
  }

  async findActive(telegramUserId: number, now: Date): Promise<SessionRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT * FROM sessions
         WHERE telegram_user_id = ?1 AND revoked_at IS NULL AND expires_at > ?2
         ORDER BY expires_at DESC LIMIT 1`,
      )
      .bind(telegramUserId, toSqlTime(now))
      .first<SessionRow>();
    return row ? toRecord(row) : null;
  }

  async extend(id: string, expiresAt: Date) {
    await this.db
      .prepare("UPDATE sessions SET expires_at = ?2 WHERE id = ?1 AND revoked_at IS NULL")
      .bind(id, toSqlTime(expiresAt))
      .run();
  }

  async revoke(id: string, now: Date) {
    await this.db
      .prepare("UPDATE sessions SET revoked_at = ?2 WHERE id = ?1 AND revoked_at IS NULL")
      .bind(id, toSqlTime(now))
      .run();
  }

  async revokeAll(telegramUserId: number, now: Date, exceptId?: string): Promise<number> {
    const res = await this.db
      .prepare(
        `UPDATE sessions SET revoked_at = ?2
         WHERE telegram_user_id = ?1 AND revoked_at IS NULL AND id != ?3`,
      )
      .bind(telegramUserId, toSqlTime(now), exceptId ?? "")
      .run();
    return res.meta.changes;
  }

  async listActive(now: Date): Promise<{ userId: number; telegramUserId: number }[]> {
    const { results } = await this.db
      .prepare(
        `SELECT DISTINCT user_id, telegram_user_id FROM sessions
         WHERE revoked_at IS NULL AND expires_at > ?1`,
      )
      .bind(toSqlTime(now))
      .all<{ user_id: number; telegram_user_id: number }>();
    return results.map((r) => ({ userId: r.user_id, telegramUserId: r.telegram_user_id }));
  }

  async deleteExpired(now: Date): Promise<number> {
    const res = await this.db
      .prepare("DELETE FROM sessions WHERE expires_at <= ?1 OR revoked_at IS NOT NULL")
      .bind(toSqlTime(now))
      .run();
    return res.meta.changes;
  }
}
