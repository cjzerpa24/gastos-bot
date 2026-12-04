import type { BudgetRecord, ExpenseRecord, ScheduledReadsRepo } from "../../app/ports";
import { toRecord as toBudget, type BudgetRow } from "./budgets-repo";
import { toRecord as toExpense, type ExpenseRow } from "./expenses-repo";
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
