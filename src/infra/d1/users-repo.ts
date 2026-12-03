import type { NewUser, UserRecord, UsersRepo } from "../../app/ports";
import type { PasswordHash } from "../crypto/password";

interface UserRow {
  id: number;
  telegram_user_id: number;
  email: string | null;
  phone: string | null;
  phone_verified: number;
  password_hash: string;
  password_salt: string;
  password_iterations: number;
  rate_reminder: number;
  full_name: string | null;
  created_at: string;
}

function toRecord(r: UserRow): UserRecord {
  return {
    id: r.id,
    telegramUserId: r.telegram_user_id,
    email: r.email,
    phone: r.phone,
    phoneVerified: r.phone_verified === 1,
    password: { hash: r.password_hash, salt: r.password_salt, iterations: r.password_iterations },
    rateReminder: r.rate_reminder === 1,
    fullName: r.full_name,
    createdAt: r.created_at,
  };
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Error && /UNIQUE constraint failed/i.test(e.message);
}

export class D1UsersRepo implements UsersRepo {
  constructor(private readonly db: D1Database) {}

  private async one(where: string, value: string | number): Promise<UserRecord | null> {
    const row = await this.db
      .prepare(`SELECT * FROM users WHERE ${where} = ?1`)
      .bind(value)
      .first<UserRow>();
    return row ? toRecord(row) : null;
  }

  findById(id: number) {
    return this.one("id", id);
  }
  findByTelegramId(telegramUserId: number) {
    return this.one("telegram_user_id", telegramUserId);
  }
  findByEmail(email: string) {
    return this.one("email", email);
  }
  findByPhone(phone: string) {
    return this.one("phone", phone);
  }

  async create(u: NewUser): Promise<UserRecord | null> {
    try {
      const row = await this.db
        .prepare(
          `INSERT INTO users (telegram_user_id, email, phone, phone_verified, password_hash, password_salt, password_iterations, full_name)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING *`,
        )
        .bind(
          u.telegramUserId,
          u.email,
          u.phone,
          u.phoneVerified ? 1 : 0,
          u.password.hash,
          u.password.salt,
          u.password.iterations,
          u.fullName ?? null,
        )
        .first<UserRow>();
      return row ? toRecord(row) : null;
    } catch (e) {
      if (isUniqueViolation(e)) return null;
      throw e;
    }
  }

  async updatePassword(userId: number, p: PasswordHash): Promise<void> {
    await this.db
      .prepare(
        "UPDATE users SET password_hash = ?2, password_salt = ?3, password_iterations = ?4 WHERE id = ?1",
      )
      .bind(userId, p.hash, p.salt, p.iterations)
      .run();
  }

  async setEmail(userId: number, email: string): Promise<boolean> {
    try {
      await this.db.prepare("UPDATE users SET email = ?2 WHERE id = ?1").bind(userId, email).run();
      return true;
    } catch (e) {
      if (isUniqueViolation(e)) return false;
      throw e;
    }
  }

  async setPhone(userId: number, phone: string, verified: boolean): Promise<boolean> {
    try {
      await this.db
        .prepare("UPDATE users SET phone = ?2, phone_verified = ?3 WHERE id = ?1")
        .bind(userId, phone, verified ? 1 : 0)
        .run();
      return true;
    } catch (e) {
      if (isUniqueViolation(e)) return false;
      throw e;
    }
  }

  async setRateReminder(userId: number, enabled: boolean): Promise<void> {
    await this.db
      .prepare("UPDATE users SET rate_reminder = ?2 WHERE id = ?1")
      .bind(userId, enabled ? 1 : 0)
      .run();
  }

  async setFullName(userId: number, fullName: string | null): Promise<void> {
    await this.db
      .prepare("UPDATE users SET full_name = ?2 WHERE id = ?1")
      .bind(userId, fullName)
      .run();
  }
}
