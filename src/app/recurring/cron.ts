import { addDays, todayCaracas } from "../../domain/dates";
import { MAX_CATCHUP_DAYS, occurrencesBetween } from "../../domain/recurrence";
import type { AppDeps } from "../deps";
import type { OccurrenceWithTemplate } from "../ports";
import {
  FOLLOWUP_DAYS,
  MAX_REMIND_DAYS,
  payOccurrence,
  type PaidOccurrence,
  type PayError,
} from "./recurring";

/** Templates scanned per run; the rest are scanned by the next run. */
export const GENERATE_BATCH = 200;
/**
 * Automatic payments per run. Each one is a full `registerExpense` (~12 queries); the rest are
 * paid by the next run, with their own due date as `spent_on`.
 */
export const AUTO_PAY_BATCH = 2;

type CronDeps = Pick<
  AppDeps,
  "recurring" | "catalog" | "expenses" | "rates" | "marketRates" | "budgets" | "now"
>;

/**
 * Creates the occurrences due from MAX_CATCHUP_DAYS ago up to today + each template's remind
 * days. Idempotent (UNIQUE recurring_id, due_date). Two statements whatever the batch size.
 */
export async function generateOccurrences(
  deps: Pick<AppDeps, "recurring" | "now">,
  limit: number = GENERATE_BATCH,
): Promise<{ templates: number; inserted: number; more: boolean }> {
  const today = todayCaracas(deps.now());
  const from = addDays(today, -MAX_CATCHUP_DAYS);
  const templates = await deps.recurring.templatesToGenerate(
    from,
    addDays(today, MAX_REMIND_DAYS),
    limit,
  );
  const rows = templates.flatMap((t) =>
    occurrencesBetween(t, from, addDays(today, t.remindDaysBefore)).map((dueDate) => ({
      recurringId: t.id,
      userId: t.userId,
      dueDate,
    })),
  );
  const inserted = await deps.recurring.insertOccurrences(rows);
  return { templates: templates.length, inserted, more: templates.length >= limit };
}

export type AutoPayResult = { telegramUserId: number } & (
  | { ok: true; paid: PaidOccurrence }
  | { ok: false; occurrence: OccurrenceWithTemplate; error: PayError }
);

/**
 * Pays due `auto` occurrences (spent_on = due date). A failure (no rate, category hidden…)
 * is marked so it is never retried automatically: the user gets a notice to pay it by hand.
 */
export async function payDueAuto(
  deps: CronDeps,
  limit: number = AUTO_PAY_BATCH,
): Promise<{ results: AutoPayResult[]; more: boolean }> {
  if (limit <= 0) return { results: [], more: true };
  const today = todayCaracas(deps.now());
  const due = await deps.recurring.dueAutoOccurrences(today, limit + 1);
  const results: AutoPayResult[] = [];
  for (const occ of due.slice(0, limit)) {
    const r = await payOccurrence(deps, occ.userId, occ.id, { spentOn: occ.dueDate });
    if (r.ok) {
      results.push({ ok: true, paid: r.value, telegramUserId: occ.telegramUserId });
    } else {
      if (r.error.kind !== "resolved") await deps.recurring.markAutoFailed(occ.id, deps.now());
      results.push({
        ok: false,
        occurrence: occ,
        error: r.error,
        telegramUserId: occ.telegramUserId,
      });
    }
  }
  return { results, more: due.length > limit };
}

/**
 * Occurrences to notify now (notices and 3-day follow-ups), at most `limit`. They are marked
 * before sending (one statement), so a rerun never sends them twice.
 */
export async function claimNotices(
  deps: Pick<AppDeps, "recurring" | "now">,
  limit: number,
): Promise<{
  notices: (OccurrenceWithTemplate & { kind: "notice" | "followup"; telegramUserId: number })[];
  more: boolean;
}> {
  if (limit <= 0) return { notices: [], more: true };
  const now = deps.now();
  const today = todayCaracas(now);
  const found = await deps.recurring.noticeCandidates(
    today,
    addDays(today, -FOLLOWUP_DAYS),
    now,
    limit + 1,
  );
  const notices = found.slice(0, limit);
  await deps.recurring.markNotified(
    notices.map((n) => n.id),
    now,
  );
  return { notices, more: found.length > limit };
}
