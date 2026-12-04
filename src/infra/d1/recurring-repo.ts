import type {
  NewRecurring,
  OccurrenceRecord,
  OccurrenceWithTemplate,
  RecurringRecord,
  RecurringRepo,
} from "../../app/ports";
import type { Frequency } from "../../domain/recurrence";
import { toSqlTime } from "./sql-time";

export interface RecurringRow {
  id: number;
  user_id: number;
  description: string;
  category: string;
  payment_method: string;
  currency: "USD" | "VES";
  amount_cents: number | null;
  frequency: Frequency;
  day_of_month: number | null;
  second_day_of_month: number | null;
  weekday: number | null;
  month_of_year: number | null;
  mode: "confirm" | "auto";
  remind_days_before: number;
  start_date: string;
  end_date: string | null;
  paused: number;
  created_at: string;
}

export const toRecurring = (r: RecurringRow): RecurringRecord => ({
  id: r.id,
  userId: r.user_id,
  description: r.description,
  category: r.category,
  paymentMethod: r.payment_method,
  currency: r.currency,
  amountCents: r.amount_cents,
  frequency: r.frequency,
  dayOfMonth: r.day_of_month,
  secondDayOfMonth: r.second_day_of_month,
  weekday: r.weekday,
  monthOfYear: r.month_of_year,
  mode: r.mode,
  remindDaysBefore: r.remind_days_before,
  startDate: r.start_date,
  endDate: r.end_date,
  paused: r.paused === 1,
  createdAt: r.created_at,
});

interface OccurrenceRow {
  id: number;
  recurring_id: number;
  user_id: number;
  due_date: string;
  status: OccurrenceRecord["status"];
  expense_id: number | null;
  reminded_at: string | null;
  followup_at: string | null;
  resolved_at: string | null;
}

export const toOccurrence = (o: OccurrenceRow): OccurrenceRecord => ({
  id: o.id,
  recurringId: o.recurring_id,
  userId: o.user_id,
  dueDate: o.due_date,
  status: o.status,
  expenseId: o.expense_id,
  remindedAt: o.reminded_at,
  followupAt: o.followup_at,
  resolvedAt: o.resolved_at,
});

/** Occurrence columns prefixed `o_`, template columns as-is (one row per occurrence). */
export const OCC_JOIN_COLUMNS = `r.*, o.id AS o_id, o.recurring_id AS o_recurring_id,
  o.user_id AS o_user_id, o.due_date AS o_due_date, o.status AS o_status,
  o.expense_id AS o_expense_id, o.reminded_at AS o_reminded_at, o.followup_at AS o_followup_at,
  o.resolved_at AS o_resolved_at`;

type JoinedRow = RecurringRow & { [K in keyof OccurrenceRow as `o_${K}`]: OccurrenceRow[K] };

export function fromJoined(row: JoinedRow): OccurrenceWithTemplate {
  return {
    ...toOccurrence({
      id: row.o_id,
      recurring_id: row.o_recurring_id,
      user_id: row.o_user_id,
      due_date: row.o_due_date,
      status: row.o_status,
      expense_id: row.o_expense_id,
      reminded_at: row.o_reminded_at,
      followup_at: row.o_followup_at,
      resolved_at: row.o_resolved_at,
    }),
    template: toRecurring(row),
  };
}

const FIELDS = [
  "description",
  "category",
  "payment_method",
  "currency",
  "amount_cents",
  "frequency",
  "day_of_month",
  "second_day_of_month",
  "weekday",
  "month_of_year",
  "mode",
  "remind_days_before",
  "start_date",
  "end_date",
  "paused",
] as const;

const values = (r: NewRecurring) => [
  r.description,
  r.category,
  r.paymentMethod,
  r.currency,
  r.amountCents,
  r.frequency,
  r.dayOfMonth,
  r.secondDayOfMonth,
  r.weekday,
  r.monthOfYear,
  r.mode,
  r.remindDaysBefore,
  r.startDate,
  r.endDate,
  r.paused ? 1 : 0,
];

export class D1RecurringRepo implements RecurringRepo {
  constructor(private readonly db: D1Database) {}

  async create(r: NewRecurring): Promise<RecurringRecord> {
    const marks = FIELDS.map((_, i) => `?${String(i + 2)}`).join(", ");
    const row = await this.db
      .prepare(
        `INSERT INTO recurring_expenses (user_id, ${FIELDS.join(", ")}) VALUES (?1, ${marks}) RETURNING *`,
      )
      .bind(r.userId, ...values(r))
      .first<RecurringRow>();
    if (!row) throw new Error("insert recurring returned no row");
    return toRecurring(row);
  }

  async get(userId: number, id: number): Promise<RecurringRecord | null> {
    const row = await this.db
      .prepare("SELECT * FROM recurring_expenses WHERE user_id = ?1 AND id = ?2")
      .bind(userId, id)
      .first<RecurringRow>();
    return row ? toRecurring(row) : null;
  }

  async list(userId: number): Promise<RecurringRecord[]> {
    const { results } = await this.db
      .prepare(
        "SELECT * FROM recurring_expenses WHERE user_id = ?1 ORDER BY paused, description, id",
      )
      .bind(userId)
      .all<RecurringRow>();
    return results.map(toRecurring);
  }

  async countActive(userId: number): Promise<number> {
    const row = await this.db
      .prepare("SELECT COUNT(*) AS n FROM recurring_expenses WHERE user_id = ?1 AND paused = 0")
      .bind(userId)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  async update(userId: number, id: number, r: NewRecurring): Promise<boolean> {
    const set = FIELDS.map((f, i) => `${f} = ?${String(i + 3)}`).join(", ");
    const res = await this.db
      .prepare(`UPDATE recurring_expenses SET ${set} WHERE user_id = ?1 AND id = ?2`)
      .bind(userId, id, ...values(r))
      .run();
    return res.meta.changes > 0;
  }

  async setPaused(userId: number, id: number, paused: boolean): Promise<boolean> {
    const res = await this.db
      .prepare("UPDATE recurring_expenses SET paused = ?3 WHERE user_id = ?1 AND id = ?2")
      .bind(userId, id, paused ? 1 : 0)
      .run();
    return res.meta.changes > 0;
  }

  async delete(userId: number, id: number): Promise<boolean> {
    const [, del] = await this.db.batch([
      this.db
        .prepare("DELETE FROM recurring_occurrences WHERE user_id = ?1 AND recurring_id = ?2")
        .bind(userId, id),
      this.db
        .prepare("DELETE FROM recurring_expenses WHERE user_id = ?1 AND id = ?2")
        .bind(userId, id),
    ]);
    return (del?.meta.changes ?? 0) > 0;
  }

  async getOccurrence(userId: number, id: number): Promise<OccurrenceWithTemplate | null> {
    const row = await this.db
      .prepare(
        `SELECT ${OCC_JOIN_COLUMNS} FROM recurring_occurrences o
         JOIN recurring_expenses r ON r.id = o.recurring_id
         WHERE o.user_id = ?1 AND o.id = ?2`,
      )
      .bind(userId, id)
      .first<JoinedRow>();
    return row ? fromJoined(row) : null;
  }

  async occurrencesBetween(userId: number, from: string, to: string) {
    const { results } = await this.db
      .prepare(
        `SELECT ${OCC_JOIN_COLUMNS} FROM recurring_occurrences o
         JOIN recurring_expenses r ON r.id = o.recurring_id
         WHERE o.user_id = ?1 AND o.due_date BETWEEN ?2 AND ?3
         ORDER BY o.due_date, o.id`,
      )
      .bind(userId, from, to)
      .all<JoinedRow>();
    return results.map(fromJoined);
  }

  async pendingOccurrences(userId: number, until: string) {
    const { results } = await this.db
      .prepare(
        `SELECT ${OCC_JOIN_COLUMNS} FROM recurring_occurrences o
         JOIN recurring_expenses r ON r.id = o.recurring_id
         WHERE o.user_id = ?1 AND o.status = 'pending' AND o.due_date <= ?2
         ORDER BY o.due_date, o.id LIMIT 50`,
      )
      .bind(userId, until)
      .all<JoinedRow>();
    return results.map(fromJoined);
  }

  async claimOccurrence(userId: number, id: number, status: "paid" | "skipped", now: Date) {
    const res = await this.db
      .prepare(
        `UPDATE recurring_occurrences SET status = ?3, resolved_at = ?4
         WHERE user_id = ?1 AND id = ?2 AND status = 'pending'`,
      )
      .bind(userId, id, status, toSqlTime(now))
      .run();
    return res.meta.changes > 0;
  }

  async attachExpense(userId: number, id: number, expenseId: number): Promise<void> {
    await this.db
      .prepare("UPDATE recurring_occurrences SET expense_id = ?3 WHERE user_id = ?1 AND id = ?2")
      .bind(userId, id, expenseId)
      .run();
  }

  async releaseOccurrence(userId: number, id: number): Promise<void> {
    await this.db
      .prepare(
        `UPDATE recurring_occurrences SET status = 'pending', resolved_at = NULL, expense_id = NULL
         WHERE user_id = ?1 AND id = ?2`,
      )
      .bind(userId, id)
      .run();
  }

  async reopenByExpense(userId: number, expenseId: number): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE recurring_occurrences SET status = 'pending', resolved_at = NULL, expense_id = NULL
         WHERE user_id = ?1 AND expense_id = ?2`,
      )
      .bind(userId, expenseId)
      .run();
    return res.meta.changes > 0;
  }

  async insertOccurrences(rows: { recurringId: number; userId: number; dueDate: string }[]) {
    if (rows.length === 0) return 0;
    // One statement per 30 rows (3 values each, ≤ 100 bound parameters).
    const stmts = [];
    for (let i = 0; i < rows.length; i += 30) {
      const chunk = rows.slice(i, i + 30);
      const marks = chunk
        .map((_, j) => `(?${String(j * 3 + 1)}, ?${String(j * 3 + 2)}, ?${String(j * 3 + 3)})`)
        .join(", ");
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO recurring_occurrences (recurring_id, user_id, due_date) VALUES ${marks}
             ON CONFLICT (recurring_id, due_date) DO NOTHING`,
          )
          .bind(...chunk.flatMap((r) => [r.recurringId, r.userId, r.dueDate])),
      );
    }
    const results = await this.db.batch(stmts);
    return results.reduce((n, r) => n + r.meta.changes, 0);
  }

  async deletePendingAfter(userId: number, id: number, date: string): Promise<number> {
    const res = await this.db
      .prepare(
        `DELETE FROM recurring_occurrences
         WHERE user_id = ?1 AND recurring_id = ?2 AND status = 'pending' AND due_date > ?3`,
      )
      .bind(userId, id, date)
      .run();
    return res.meta.changes;
  }

  async templatesToGenerate(from: string, horizon: string, limit: number) {
    const { results } = await this.db
      .prepare(
        `SELECT r.* FROM recurring_expenses r
         WHERE r.paused = 0 AND r.start_date <= ?2 AND (r.end_date IS NULL OR r.end_date >= ?1)
           AND COALESCE((SELECT MAX(o.due_date) FROM recurring_occurrences o
                         WHERE o.recurring_id = r.id), '') < ?2
         ORDER BY r.id LIMIT ?3`,
      )
      .bind(from, horizon, limit)
      .all<RecurringRow>();
    return results.map(toRecurring);
  }

  async dueAutoOccurrences(today: string, limit: number) {
    const { results } = await this.db
      .prepare(
        `SELECT ${OCC_JOIN_COLUMNS}, u.telegram_user_id AS tg FROM recurring_occurrences o
         JOIN recurring_expenses r ON r.id = o.recurring_id
         JOIN users u ON u.id = o.user_id
         WHERE o.status = 'pending' AND r.mode = 'auto' AND o.due_date <= ?1
           AND o.followup_at IS NULL
         ORDER BY o.due_date, o.id LIMIT ?2`,
      )
      .bind(today, limit)
      .all<JoinedRow & { tg: number }>();
    return results.map((r) => ({ ...fromJoined(r), telegramUserId: r.tg }));
  }

  async noticeCandidates(today: string, followupBefore: string, now: Date, limit: number) {
    const { results } = await this.db
      .prepare(
        `SELECT ${OCC_JOIN_COLUMNS}, u.telegram_user_id AS tg,
           CASE WHEN o.reminded_at IS NULL THEN 'notice' ELSE 'followup' END AS kind
         FROM recurring_occurrences o
         JOIN recurring_expenses r ON r.id = o.recurring_id
         JOIN users u ON u.id = o.user_id
         WHERE o.status = 'pending'
           AND EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = o.user_id
                         AND s.revoked_at IS NULL AND s.expires_at > ?3)
           AND (
             (o.reminded_at IS NULL AND date(o.due_date, '-' || r.remind_days_before || ' days') <= ?1
               AND (r.mode = 'confirm' OR o.due_date > ?1))
             OR (o.reminded_at IS NOT NULL AND o.followup_at IS NULL AND r.mode = 'confirm'
               AND o.due_date <= ?2)
           )
         ORDER BY o.due_date, o.id LIMIT ?4`,
      )
      .bind(today, followupBefore, toSqlTime(now), limit)
      .all<JoinedRow & { tg: number; kind: "notice" | "followup" }>();
    return results.map((r) => ({ ...fromJoined(r), kind: r.kind, telegramUserId: r.tg }));
  }

  async markNotified(ids: number[], now: Date): Promise<void> {
    if (ids.length === 0) return;
    const marks = ids
      .slice(0, 95)
      .map((_, i) => `?${String(i + 2)}`)
      .join(", ");
    // SET expressions see the old row: a first notice sets reminded_at, a second the follow-up.
    await this.db
      .prepare(
        `UPDATE recurring_occurrences SET
           followup_at = CASE WHEN reminded_at IS NULL THEN followup_at ELSE ?1 END,
           reminded_at = COALESCE(reminded_at, ?1)
         WHERE id IN (${marks})`,
      )
      .bind(toSqlTime(now), ...ids.slice(0, 95))
      .run();
  }

  async markAutoFailed(id: number, now: Date): Promise<void> {
    await this.db
      .prepare(
        `UPDATE recurring_occurrences SET reminded_at = COALESCE(reminded_at, ?2), followup_at = ?2
         WHERE id = ?1`,
      )
      .bind(id, toSqlTime(now))
      .run();
  }

  async lastPaidAmounts(userId: number, recurringIds: number[]): Promise<Map<number, number>> {
    const out = new Map<number, number>();
    if (recurringIds.length === 0) return out;
    const marks = recurringIds
      .slice(0, 90)
      .map((_, i) => `?${String(i + 2)}`)
      .join(", ");
    const { results } = await this.db
      .prepare(
        `SELECT e.recurring_id, e.amount_cents FROM expenses e
         WHERE e.user_id = ?1 AND e.recurring_id IN (${marks})
           AND e.id = (SELECT MAX(x.id) FROM expenses x
                       WHERE x.user_id = ?1 AND x.recurring_id = e.recurring_id)`,
      )
      .bind(userId, ...recurringIds.slice(0, 90))
      .all<{ recurring_id: number; amount_cents: number }>();
    for (const r of results) out.set(r.recurring_id, r.amount_cents);
    return out;
  }
}
