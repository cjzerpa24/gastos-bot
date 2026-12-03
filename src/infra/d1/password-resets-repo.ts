import type { OneTimeTokensRepo } from "../../app/ports";
import { toSqlTime } from "./sql-time";

/** Tables with the one-time token shape (token_hash, user_id, expires_at, used_at). */
export type OneTimeTokensTable = "password_resets" | "web_login_links";

export class D1OneTimeTokensRepo implements OneTimeTokensRepo {
  constructor(
    private readonly db: D1Database,
    // Fixed set of names (never user input), so interpolating it into SQL is safe.
    private readonly table: OneTimeTokensTable,
  ) {}

  async create(r: { tokenHash: string; userId: number; expiresAt: Date }): Promise<void> {
    await this.db
      .prepare(`INSERT INTO ${this.table} (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)`)
      .bind(r.tokenHash, r.userId, toSqlTime(r.expiresAt))
      .run();
  }

  async findActive(tokenHash: string, now: Date): Promise<{ userId: number } | null> {
    const row = await this.db
      .prepare(
        `SELECT user_id FROM ${this.table}
         WHERE token_hash = ?1 AND used_at IS NULL AND expires_at > ?2`,
      )
      .bind(tokenHash, toSqlTime(now))
      .first<{ user_id: number }>();
    return row ? { userId: row.user_id } : null;
  }

  async consume(tokenHash: string, now: Date): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE ${this.table} SET used_at = ?2
         WHERE token_hash = ?1 AND used_at IS NULL AND expires_at > ?2`,
      )
      .bind(tokenHash, toSqlTime(now))
      .run();
    return res.meta.changes === 1;
  }

  async revokeAllForUser(userId: number, now: Date): Promise<void> {
    await this.db
      .prepare(`UPDATE ${this.table} SET used_at = ?2 WHERE user_id = ?1 AND used_at IS NULL`)
      .bind(userId, toSqlTime(now))
      .run();
  }

  async deleteExpired(now: Date): Promise<number> {
    const res = await this.db
      .prepare(`DELETE FROM ${this.table} WHERE expires_at <= ?1 OR used_at IS NOT NULL`)
      .bind(toSqlTime(now))
      .run();
    return res.meta.changes;
  }
}

export class D1PasswordResetsRepo extends D1OneTimeTokensRepo {
  constructor(db: D1Database) {
    super(db, "password_resets");
  }
}
