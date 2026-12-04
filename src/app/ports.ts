import type { OccurrenceLike } from "../domain/recurring-summary";
import type { RecurrenceRule } from "../domain/recurrence";
import type { RateSource } from "./rates/resolve-rate";
import type { Market, MarketPair, MarketQuote } from "../domain/market-rates";
import type { CatalogKind, CustomItem } from "../domain/catalog";
import type { ExpenseFilter } from "../domain/expense-filter";
import type { PasswordHash } from "../infra/crypto/password";

/** Repository interfaces used by the use cases. D1 implementations live in src/infra/d1. */

export interface UserRecord {
  id: number;
  telegramUserId: number;
  email: string | null;
  phone: string | null;
  phoneVerified: boolean;
  password: PasswordHash;
  rateReminder: boolean;
  /** Optional, set by the user (`/nombre`, web Account tab). */
  fullName: string | null;
  createdAt: string;
}

export interface NewUser {
  telegramUserId: number;
  email: string | null;
  phone: string | null;
  phoneVerified: boolean;
  password: PasswordHash;
  /** Already normalized (`normalizeFullName`); null or absent = not set. */
  fullName?: string | null;
}

export interface UsersRepo {
  findById(id: number): Promise<UserRecord | null>;
  findByTelegramId(telegramUserId: number): Promise<UserRecord | null>;
  findByEmail(email: string): Promise<UserRecord | null>;
  findByPhone(phone: string): Promise<UserRecord | null>;
  /** Returns null when the telegram id, email or phone is already taken. */
  create(user: NewUser): Promise<UserRecord | null>;
  updatePassword(userId: number, password: PasswordHash): Promise<void>;
  /** Returns false when the email is already used by someone else. */
  setEmail(userId: number, email: string): Promise<boolean>;
  /** Returns false when the phone is already used by someone else. */
  setPhone(userId: number, phone: string, verified: boolean): Promise<boolean>;
  setRateReminder(userId: number, enabled: boolean): Promise<void>;
  /** null removes the name. */
  setFullName(userId: number, fullName: string | null): Promise<void>;
}

export interface SessionRecord {
  id: string;
  userId: number;
  telegramUserId: number;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface SessionsRepo {
  create(session: {
    id: string;
    userId: number;
    telegramUserId: number;
    expiresAt: Date;
  }): Promise<void>;
  /** Latest non-revoked, non-expired session for this Telegram user. */
  findActive(telegramUserId: number, now: Date): Promise<SessionRecord | null>;
  extend(id: string, expiresAt: Date): Promise<void>;
  revoke(id: string, now: Date): Promise<void>;
  /** Revokes every active session of the Telegram user except `exceptId`. */
  revokeAll(telegramUserId: number, now: Date, exceptId?: string): Promise<number>;
  /** Telegram ids that currently hold an active session, with their user ids. */
  listActive(now: Date): Promise<{ userId: number; telegramUserId: number }[]>;
  deleteExpired(now: Date): Promise<number>;
}

export interface WebSessionsRepo {
  create(s: { tokenHash: string; userId: number; expiresAt: Date }): Promise<void>;
  findActive(tokenHash: string, now: Date): Promise<{ userId: number } | null>;
  revoke(tokenHash: string, now: Date): Promise<void>;
  revokeAllForUser(userId: number, now: Date): Promise<number>;
  deleteExpired(now: Date): Promise<number>;
}

/** Single-use, short-lived tokens stored as SHA-256 (password resets, dashboard links). */
export interface OneTimeTokensRepo {
  create(r: { tokenHash: string; userId: number; expiresAt: Date }): Promise<void>;
  findActive(tokenHash: string, now: Date): Promise<{ userId: number } | null>;
  /** Marks the token used; false when it was already used or expired (single use). */
  consume(tokenHash: string, now: Date): Promise<boolean>;
  revokeAllForUser(userId: number, now: Date): Promise<void>;
  deleteExpired(now: Date): Promise<number>;
}

export type PasswordResetsRepo = OneTimeTokensRepo;

export interface AuthAttemptsRepo {
  record(key: string, success: boolean, now: Date): Promise<void>;
  /** Failure timestamps (ascending) newer than `since` and newer than the key's last success. */
  recentFailures(key: string, since: Date): Promise<Date[]>;
  deleteOlderThan(cutoff: Date): Promise<number>;
}

export interface Conversation<D = Record<string, unknown>> {
  telegramUserId: number;
  flow: string;
  step: string;
  data: D;
  expiresAt: Date;
}

export interface ConversationsRepo {
  get(telegramUserId: number, now: Date): Promise<Conversation | null>;
  /** Like `get` but also returns an expired conversation (to tell the user it expired). */
  peek(telegramUserId: number): Promise<Conversation | null>;
  set(conversation: Conversation): Promise<void>;
  delete(telegramUserId: number): Promise<void>;
  deleteExpired(now: Date): Promise<number>;
}

// ---- expenses & rates (phase 2)

export interface ExpenseRecord {
  /** Internal id (global). Never shown to users. */
  id: number;
  /** Per-user number shown as #1, #2… and used by /borrar, /estado and buttons. */
  number: number;
  userId: number;
  spentOn: string;
  description: string;
  category: string;
  currency: "USD" | "VES";
  amountCents: number;
  rateMilli: number | null;
  amountUsdCents: number | null;
  amountVesCents: number | null;
  paymentMethod: string;
  status: "Pagado" | "Pendiente" | "Parcial" | "Anulado";
  note: string | null;
  createdAt: string;
  /** Where the rate came from (PLAN 8.9); null without a rate or for older expenses. */
  rateSource: RateSource | null;
  /** Template that generated it (PLAN 9.1); no FK, it outlives the template. */
  recurringId: number | null;
}

export type NewExpense = Omit<
  ExpenseRecord,
  "id" | "number" | "createdAt" | "rateSource" | "recurringId"
> & {
  createdAt?: Date;
  rateSource?: RateSource | null;
  recurringId?: number | null;
};

export interface ExpensesRepo {
  create(e: NewExpense): Promise<ExpenseRecord>;
  /** By per-user number (`#n`). */
  findByNumber(userId: number, number: number): Promise<ExpenseRecord | null>;
  /** Expenses with `start <= spent_on < end`, oldest first. */
  listBetween(userId: number, start: string, end: string): Promise<ExpenseRecord[]>;
  latest(userId: number, limit: number): Promise<ExpenseRecord[]>;
  updateStatus(userId: number, number: number, status: ExpenseRecord["status"]): Promise<boolean>;
  /** Filtered page, newest first, plus the match count and the USD sum of non-voided matches. */
  search(
    userId: number,
    filter: ExpenseFilter,
    limit: number,
    offset: number,
  ): Promise<{ rows: ExpenseRecord[]; total: number; sumUsdCents: number }>;
  /** Distinct category and payment-method names used in the user's expenses. */
  usedNames(userId: number): Promise<{ categories: string[]; methods: string[] }>;
  /** Expenses dated `date` that were saved without a rate. */
  listMissingRate(userId: number, date: string): Promise<ExpenseRecord[]>;
  /** Sets the rate and both amounts, only if the expense still has no rate. */
  fillRate(userId: number, id: number, fill: RateFill): Promise<boolean>;
  delete(userId: number, number: number): Promise<boolean>;
}

export interface RateFill {
  rateMilli: number;
  rateSource?: RateSource;
  amountUsdCents: number;
  amountVesCents: number;
}

export interface RateRecord {
  userId: number;
  rateDate: string;
  rateMilli: number;
  source: string;
}

export interface RatesRepo {
  upsert(rate: RateRecord): Promise<void>;
  get(userId: number, date: string): Promise<RateRecord | null>;
  /** Most recent rate with `from <= rate_date <= to`. */
  latestBetween(userId: number, from: string, to: string): Promise<RateRecord | null>;
  /** Most recent rate on or before `date`. */
  latestOnOrBefore(userId: number, date: string): Promise<RateRecord | null>;
}

export interface MarketRatesRepo {
  /** Inserts or, when the sample is not older than the stored one, replaces the day's rate. */
  upsert(q: MarketQuote): Promise<void>;
  /** Most recent rate of a market/pair with `from <= rate_date <= to`. */
  latestBetween(
    market: Market,
    pair: MarketPair,
    from: string,
    to: string,
  ): Promise<MarketQuote | null>;
  /** Every stored rate with `from <= rate_date <= to`. */
  listBetween(from: string, to: string): Promise<MarketQuote[]>;
}

export interface CatalogRepo {
  /** The user's own categories and methods, oldest first. */
  listCustom(userId: number): Promise<CustomItem[]>;
  /** Codes of base items the user hid. */
  listHidden(userId: number): Promise<string[]>;
  /** Null when the user already has an item of that kind with the same compact name. */
  addCustom(userId: number, kind: CatalogKind, name: string): Promise<CustomItem | null>;
  deleteCustom(userId: number, id: number): Promise<boolean>;
  setHidden(userId: number, code: string, hidden: boolean): Promise<void>;
}

export interface BudgetRecord {
  userId: number;
  /** Category name, as stored in expenses. */
  category: string;
  amountUsdCents: number;
}

export interface BudgetsRepo {
  /** The user's budgets, by category name. */
  list(userId: number): Promise<BudgetRecord[]>;
  get(userId: number, category: string): Promise<BudgetRecord | null>;
  upsert(b: BudgetRecord): Promise<void>;
  delete(userId: number, category: string): Promise<boolean>;
}

export type JobStatus = "running" | "ok" | "error";

export interface JobRunsRepo {
  /**
   * Marks a run as `running` unless it already finished `ok`.
   * Returns false when it is already `ok` (the caller skips it).
   */
  start(job: string, runKey: string, now: Date): Promise<boolean>;
  finish(job: string, runKey: string, status: JobStatus, now: Date, detail?: string): Promise<void>;
  /** Marks an existing, unfinished-or-failed run as `running` again; false if absent or `ok`. */
  resume(job: string, runKey: string, now: Date): Promise<boolean>;
  /** Inserts an `ok` mark; false if it already existed (used for per-user marks and alerts). */
  mark(job: string, runKey: string, now: Date): Promise<boolean>;
  /** Inserts `ok` marks for these keys; returns the keys that were new (claimed by this call). */
  markMany(job: string, runKeys: string[], now: Date): Promise<string[]>;
  /** Statuses of the latest finished runs of these jobs, newest first. */
  recentStatuses(jobs: string[], limit: number): Promise<JobStatus[]>;
}

/** Bulk reads for the crons: one query for all users instead of one per user (PLAN 8.3). */
export interface ScheduledReadsRepo {
  /** Users with an active session and no `monthly_report` mark for `month`, by user id. */
  pendingMonthlyReports(
    month: string,
    now: Date,
    limit: number,
  ): Promise<{ userId: number; telegramUserId: number }[]>;
  expensesForUsers(userIds: number[], start: string, end: string): Promise<ExpenseRecord[]>;
  budgetsForUsers(userIds: number[]): Promise<BudgetRecord[]>;
  /** Recurring occurrences of these users due in `[start, end]`, with the template's amount. */
  recurringOccurrencesForUsers(
    userIds: number[],
    start: string,
    end: string,
  ): Promise<(OccurrenceLike & { userId: number })[]>;
  /** Expenses without a rate with `from <= spent_on <= to`, oldest first, any user. */
  missingRates(from: string, to: string, limit: number): Promise<ExpenseRecord[]>;
  /** Own rates of these users with `from <= rate_date <= to`. */
  ownRatesForUsers(userIds: number[], from: string, to: string): Promise<RateRecord[]>;
  /** Fills the rate of expenses that still have none, in one statement; returns how many. */
  fillRates(fills: (RateFill & { userId: number; id: number })[]): Promise<number>;
  /** Telegram ids with an active session, the reminder on and no own rate for `today`. */
  reminderTargets(today: string, now: Date, limit: number): Promise<number[]>;
}

export interface UsageCountersRepo {
  /** Adds 1 to the user's counter of `kind` for `day` unless it reached `limit`; false then. */
  tryIncrement(userId: number, kind: string, day: string, limit: number): Promise<boolean>;
  /** Deletes counters of days before `day`. */
  deleteBefore(day: string): Promise<number>;
}

export type RecurringMode = "confirm" | "auto";

export interface RecurringRecord extends RecurrenceRule {
  id: number;
  userId: number;
  description: string;
  /** Category and method by name, like expenses. */
  category: string;
  paymentMethod: string;
  currency: "USD" | "VES";
  /** null = variable amount (asked on each occurrence). */
  amountCents: number | null;
  mode: RecurringMode;
  remindDaysBefore: number;
  createdAt: string;
}

export type NewRecurring = Omit<RecurringRecord, "id" | "createdAt">;

export type OccurrenceStatus = "pending" | "paid" | "skipped";

export interface OccurrenceRecord {
  id: number;
  recurringId: number;
  userId: number;
  dueDate: string;
  status: OccurrenceStatus;
  expenseId: number | null;
  remindedAt: string | null;
  followupAt: string | null;
  resolvedAt: string | null;
}

export interface OccurrenceWithTemplate extends OccurrenceRecord {
  template: RecurringRecord;
}

export interface RecurringRepo {
  create(r: NewRecurring): Promise<RecurringRecord>;
  get(userId: number, id: number): Promise<RecurringRecord | null>;
  list(userId: number): Promise<RecurringRecord[]>;
  countActive(userId: number): Promise<number>;
  /** Replaces the editable fields. */
  update(userId: number, id: number, r: NewRecurring): Promise<boolean>;
  setPaused(userId: number, id: number, paused: boolean): Promise<boolean>;
  /** Deletes the template and its occurrences; generated expenses are kept. */
  delete(userId: number, id: number): Promise<boolean>;

  getOccurrence(userId: number, id: number): Promise<OccurrenceWithTemplate | null>;
  /** Occurrences with `from <= due_date <= to`, oldest first. */
  occurrencesBetween(userId: number, from: string, to: string): Promise<OccurrenceWithTemplate[]>;
  pendingOccurrences(userId: number, until: string): Promise<OccurrenceWithTemplate[]>;
  /** pending → `status`, atomically; false when it was not pending. */
  claimOccurrence(
    userId: number,
    id: number,
    status: "paid" | "skipped",
    now: Date,
  ): Promise<boolean>;
  attachExpense(userId: number, id: number, expenseId: number): Promise<void>;
  /** Back to pending (a payment that could not be registered). */
  releaseOccurrence(userId: number, id: number): Promise<void>;
  /** The occurrence paid with this expense goes back to pending; false if none. */
  reopenByExpense(userId: number, expenseId: number): Promise<boolean>;
  /** Inserts occurrences, ignoring ones that already exist; returns how many were new. */
  insertOccurrences(
    rows: { recurringId: number; userId: number; dueDate: string }[],
  ): Promise<number>;
  /** Removes pending occurrences after `date` (the template changed or was paused). */
  deletePendingAfter(userId: number, id: number, date: string): Promise<number>;

  // Cron only (all users, bounded by `limit`; PLAN 9.2.4).
  /** Active templates in their validity window whose latest occurrence is before `horizon`. */
  templatesToGenerate(from: string, horizon: string, limit: number): Promise<RecurringRecord[]>;
  /** Pending `auto` occurrences due by `today` that were not attempted yet. */
  dueAutoOccurrences(
    today: string,
    limit: number,
  ): Promise<(OccurrenceWithTemplate & { telegramUserId: number })[]>;
  /**
   * Occurrences that need a message, for users with an active bot session: the notice (by
   * due date − remind days; `auto` ones only before their date) and the follow-up of a
   * `confirm` one still pending FOLLOWUP_DAYS after its date.
   */
  noticeCandidates(
    today: string,
    followupBefore: string,
    now: Date,
    limit: number,
  ): Promise<(OccurrenceWithTemplate & { kind: "notice" | "followup"; telegramUserId: number })[]>;
  /** Marks a first notice (reminded_at) or the follow-up (followup_at), in one statement. */
  markNotified(ids: number[], now: Date): Promise<void>;
  /** Auto payment failed: notify instead, and never retry it automatically. */
  markAutoFailed(id: number, now: Date): Promise<void>;
  /** Amount of the latest expense generated by each template (for "≈" projections). */
  lastPaidAmounts(userId: number, recurringIds: number[]): Promise<Map<number, number>>;
}
