import { STATUSES, type Status } from "./catalog";
import { addDays } from "./dates";
import { parseAmount } from "./parse-amount";
import { err, ok, type Result } from "./result";

/** Filters for the web expense list, dashboard and CSV export (PLAN Fase 7). */
export interface ExpenseFilter {
  /** Inclusive `YYYY-MM-DD` bounds. */
  from: string;
  to: string;
  /** Exact category / payment method name as stored in the expense. */
  category: string | null;
  method: string | null;
  status: Status | null;
  minUsdCents: number | null;
  maxUsdCents: number | null;
}

export type FilterError = "date" | "range" | "status" | "amount" | "text";

export const MAX_RANGE_DAYS = 366;
const MAX_TEXT = 80;

/** Strict `YYYY-MM-DD` that is a real calendar date. */
export function isIsoDate(v: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && addDays(v, 0) === v;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

interface Params {
  get(name: string): string | null;
}

export function parseExpenseFilter(
  params: Params,
  today: string,
): Result<ExpenseFilter, FilterError> {
  const get = (k: string) => (params.get(k) ?? "").trim();
  const from = get("from") || `${today.slice(0, 8)}01`;
  const to = get("to") || today;
  if (!isIsoDate(from) || !isIsoDate(to)) return err("date");
  const span = daysBetween(from, to);
  if (span < 0 || span >= MAX_RANGE_DAYS) return err("range");

  const text = (k: string) => get(k) || null;
  const category = text("category");
  const method = text("method");
  if ((category?.length ?? 0) > MAX_TEXT || (method?.length ?? 0) > MAX_TEXT) return err("text");

  const statusRaw = get("status");
  if (statusRaw && !STATUSES.includes(statusRaw as Status)) return err("status");

  const amount = (k: string): Result<number | null, FilterError> => {
    const raw = get(k);
    if (!raw) return ok(null);
    const r = parseAmount(raw);
    return r.ok ? ok(r.value) : err("amount");
  };
  const min = amount("min");
  const max = amount("max");
  if (!min.ok) return min;
  if (!max.ok) return max;
  if (min.value !== null && max.value !== null && min.value > max.value) return err("amount");

  return ok({
    from,
    to,
    category,
    method,
    status: statusRaw ? (statusRaw as Status) : null,
    minUsdCents: min.value,
    maxUsdCents: max.value,
  });
}
