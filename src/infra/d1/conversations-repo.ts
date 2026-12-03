import type { Conversation, ConversationsRepo } from "../../app/ports";
import { fromSqlTime, toSqlTime } from "./sql-time";

interface ConversationRow {
  telegram_user_id: number;
  flow: string;
  step: string;
  data: string;
  expires_at: string;
}

function parseData(raw: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(raw);
    return v !== null && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function toConversation(row: ConversationRow): Conversation {
  return {
    telegramUserId: row.telegram_user_id,
    flow: row.flow,
    step: row.step,
    data: parseData(row.data),
    expiresAt: fromSqlTime(row.expires_at),
  };
}

export class D1ConversationsRepo implements ConversationsRepo {
  constructor(private readonly db: D1Database) {}

  async get(telegramUserId: number, now: Date): Promise<Conversation | null> {
    const row = await this.db
      .prepare("SELECT * FROM conversations WHERE telegram_user_id = ?1 AND expires_at > ?2")
      .bind(telegramUserId, toSqlTime(now))
      .first<ConversationRow>();
    return row ? toConversation(row) : null;
  }

  async peek(telegramUserId: number): Promise<Conversation | null> {
    const row = await this.db
      .prepare("SELECT * FROM conversations WHERE telegram_user_id = ?1")
      .bind(telegramUserId)
      .first<ConversationRow>();
    return row ? toConversation(row) : null;
  }

  async set(c: Conversation) {
    await this.db
      .prepare(
        `INSERT INTO conversations (telegram_user_id, flow, step, data, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (telegram_user_id) DO UPDATE SET
           flow = excluded.flow, step = excluded.step, data = excluded.data, expires_at = excluded.expires_at`,
      )
      .bind(c.telegramUserId, c.flow, c.step, JSON.stringify(c.data), toSqlTime(c.expiresAt))
      .run();
  }

  async delete(telegramUserId: number) {
    await this.db
      .prepare("DELETE FROM conversations WHERE telegram_user_id = ?1")
      .bind(telegramUserId)
      .run();
  }

  async deleteExpired(now: Date): Promise<number> {
    const res = await this.db
      .prepare("DELETE FROM conversations WHERE expires_at <= ?1")
      .bind(toSqlTime(now))
      .run();
    return res.meta.changes;
  }
}
