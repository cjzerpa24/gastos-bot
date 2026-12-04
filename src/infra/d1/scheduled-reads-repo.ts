import type {
  BudgetRecord,
  ExpenseRecord,
  RateFill,
  RateRecord,
  ScheduledReadsRepo,
} from "../../app/ports";
import { toRecord as toBudget, type BudgetRow } from "./budgets-repo";
import { toRecord as toExpense, type ExpenseRow } from "./expenses-repo";
import { toRecord as toRate, type RateRow } from "./rates-repo";
import { toSqlTime } from "./sql-time";

/** D1 caps bound parameters at 100 per statement; the crons work in batches of ≤ 40 users. */
const MAX_IDS = 90;

const placeholders = (n: number, from: number) =>
  Array.from({ length: n }, (_, i) => `?${String(i + from)}`).join(", ");

function checkIds(ids: number[]) {
  if (ids.length > MAX_IDS) throw new Error("too_many_ids");
}

export class D1ScheduledReadsRepo implements ScheduledReadsRepo {
  constructor(private readonly db: D1Database) {}

  async pendingMonthlyReports(month: string, now: Date, limit: number) {
    const { results } = await this.db
      .prepare(
        `SELECT s.user_id, MIN(s.telegram_user_id) AS telegram_user_id FROM sessions s
         WHERE s.revoked_at IS NULL AND s.expires_at > ?1
           AND NOT EXISTS (SELECT 1 FROM job_runs j
             WHERE j.job = 'monthly_report' AND j.run_key = ?2 || ':' || s.user_id)
         GROUP BY s.user_id ORDER BY s.user_id LIMIT ?3`,
      )
      .bind(toSqlTime(now), month, limit)
      .all<{ user_id: number; telegram_user_id: number }>();
    return results.map((r) => ({ userId: r.user_id, telegramUserId: r.telegram_user_id }));
  }

  async expensesForUsers(userIds: number[], start: string, end: string): Promise<ExpenseRecord[]> {
    if (userIds.length === 0) return [];
    checkIds(userIds);
    const { results } = await this.db
      .prepare(
        `SELECT * FROM expenses WHERE spent_on >= ?1 AND spent_on < ?2
           AND user_id IN (${placeholders(userIds.length, 3)})
         ORDER BY user_id, spent_on ASC, id ASC`,
      )
      .bind(start, end, ...userIds)
      .all<ExpenseRow>();
    return results.map(toExpense);
  }

  async budgetsForUsers(userIds: number[]): Promise<BudgetRecord[]> {
    if (userIds.length === 0) return [];
    checkIds(userIds);
    const { results } = await this.db
      .prepare(
        `SELECT * FROM budgets WHERE user_id IN (${placeholders(userIds.length, 1)})
         ORDER BY user_id, category`,
      )
      .bind(...userIds)
      .all<BudgetRow>();
    return results.map(toBudget);
  }

  async recurringOccurrencesForUsers(userIds: number[], start: string, end: string) {
    if (userIds.length === 0) return [];
    checkIds(userIds);
    const n = userIds.length;
    const { results } = await this.db
      .prepare(
        `SELECT o.user_id, o.recurring_id, o.due_date, o.status, o.expense_id,
                r.amount_cents, r.currency
         FROM recurring_occurrences o JOIN recurring_expenses r ON r.id = o.recurring_id
         WHERE o.user_id IN (${placeholders(n, 1)})
           AND o.due_date BETWEEN ?${String(n + 1)} AND ?${String(n + 2)}`,
      )
      .bind(...userIds, start, end)
      .all<{
        user_id: number;
        recurring_id: number;
        due_date: string;
        status: "pending" | "paid" | "skipped";
        expense_id: number | null;
        amount_cents: number | null;
        currency: "USD" | "VES";
      }>();
    return results.map((r) => ({
      userId: r.user_id,
      recurringId: r.recurring_id,
      dueDate: r.due_date,
      status: r.status,
      expenseId: r.expense_id,
      amountCents: r.amount_cents,
      currency: r.currency,
    }));
  }

  async missingRates(from: string, to: string, limit: number): Promise<ExpenseRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM expenses WHERE rate_milli IS NULL AND spent_on BETWEEN ?1 AND ?2
         ORDER BY spent_on ASC, id ASC LIMIT ?3`,
      )
      .bind(from, to, limit)
      .all<ExpenseRow>();
    return results.map(toExpense);
  }

  async ownRatesForUsers(userIds: number[], from: string, to: string): Promise<RateRecord[]> {
    if (userIds.length === 0) return [];
    checkIds(userIds);
    const { results } = await this.db
      .prepare(
        `SELECT * FROM rates WHERE rate_date BETWEEN ?1 AND ?2
           AND user_id IN (${placeholders(userIds.length, 3)})`,
      )
      .bind(from, to, ...userIds)
      .all<RateRow>();
    return results.map(toRate);
  }

  async fillRates(fills: (RateFill & { userId: number; id: number })[]): Promise<number> {
    if (fills.length === 0) return 0;
    if (fills.length > 20) throw new Error("too_many_fills"); // 5 bound values each, ≤ 100
    const N = 5;
    const cases = (col: number) =>
      fills.map((_, i) => `WHEN ?${String(i * N + 1)} THEN ?${String(i * N + col)}`).join(" ");
    const params = fills.flatMap((f) => [
      f.id,
      f.rateMilli,
      f.amountUsdCents,
      f.amountVesCents,
      f.rateSource ?? null,
    ]);
    const ids = fills.map((_, i) => `?${String(i * N + 1)}`).join(", ");
    // The owner check is implicit: each id belongs to exactly one user, read in the same run.
    const res = await this.db
      .prepare(
        `UPDATE expenses SET
           rate_milli = CASE id ${cases(2)} END,
           amount_usd_cents = CASE id ${cases(3)} END,
           amount_ves_cents = CASE id ${cases(4)} END,
           rate_source = CASE id ${cases(5)} END
         WHERE id IN (${ids}) AND rate_milli IS NULL`,
      )
      .bind(...params)
      .run();
    return res.meta.changes;
  }

  async reminderTargets(today: string, now: Date, limit: number): Promise<number[]> {
    const { results } = await this.db
      .prepare(
        `SELECT DISTINCT s.telegram_user_id FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.revoked_at IS NULL AND s.expires_at > ?1 AND u.rate_reminder = 1
           AND NOT EXISTS (SELECT 1 FROM rates r WHERE r.user_id = s.user_id AND r.rate_date = ?2)
         ORDER BY s.telegram_user_id LIMIT ?3`,
      )
      .bind(toSqlTime(now), today, limit)
      .all<{ telegram_user_id: number }>();
    return results.map((r) => r.telegram_user_id);
  }
}
