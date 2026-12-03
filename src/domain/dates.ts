import { err, ok, type Result } from "./result";

/** America/Caracas is UTC-4 all year (no DST). */
export const CARACAS_OFFSET_MS = -4 * 60 * 60_000;

export const MONTH_NAMES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
] as const;

/** `YYYY-MM-DD` of `now` in Caracas. */
export function todayCaracas(now: Date): string {
  return new Date(now.getTime() + CARACAS_OFFSET_MS).toISOString().slice(0, 10);
}

/** Adds days to a `YYYY-MM-DD` date. */
export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function yesterdayCaracas(now: Date): string {
  return addDays(todayCaracas(now), -1);
}

function isValidDate(y: number, m: number, d: number): boolean {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/**
 * Parses `d=` values: `YYYY-MM-DD`, `dd/mm`, `dd/mm/aaaa`, `hoy`, `ayer`.
 * `dd/mm` without year uses the current year, or the previous one if that date is in the future.
 */
export function parseDate(raw: string, now: Date): Result<string, "invalid_date"> {
  const text = raw.trim().toLowerCase();
  const today = todayCaracas(now);
  if (text === "hoy") return ok(today);
  if (text === "ayer") return ok(addDays(today, -1));

  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return isValidDate(y, mo, d) ? ok(iso(y, mo, d)) : err("invalid_date");
  }
  m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/.exec(text);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    if (m[3]) {
      const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      return isValidDate(y, mo, d) ? ok(iso(y, mo, d)) : err("invalid_date");
    }
    const year = Number(today.slice(0, 4));
    if (isValidDate(year, mo, d) && iso(year, mo, d) <= today) return ok(iso(year, mo, d));
    return isValidDate(year - 1, mo, d) ? ok(iso(year - 1, mo, d)) : err("invalid_date");
  }
  return err("invalid_date");
}

/** `YYYY-MM-DD` → `dd/mm/aaaa`. */
export function formatDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  return `${d ?? ""}/${m ?? ""}/${y ?? ""}`;
}

/** `YYYY-MM-DD` → `dd/mm`. */
export function formatDayMonth(isoDate: string): string {
  return formatDate(isoDate).slice(0, 5);
}

/** A calendar month `YYYY-MM`. */
export type Month = string;

export function currentMonth(now: Date): Month {
  return todayCaracas(now).slice(0, 7);
}

export function addMonths(month: Month, n: number): Month {
  const [y, m] = month.split("-").map(Number);
  const idx = (y ?? 0) * 12 + (m ?? 1) - 1 + n;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

/** Inclusive start, exclusive end: `{ start: "2026-11-01", end: "2026-12-01" }`. */
export function monthRange(month: Month): { start: string; end: string } {
  return { start: `${month}-01`, end: `${addMonths(month, 1)}-01` };
}

/** `2026-11` → `noviembre 2026`. */
export function monthLabel(month: Month): string {
  const [y, m] = month.split("-");
  return `${MONTH_NAMES[Number(m) - 1] ?? ""} ${y ?? ""}`;
}

export function monthName(month: Month): string {
  return MONTH_NAMES[Number(month.split("-")[1]) - 1] ?? "";
}

/**
 * Parses the `/resumen` argument: empty (current month), `YYYY-MM`, `MM` (current year, or the
 * previous one if that month has not started yet), `anterior` (previous month).
 */
export function parseMonthArg(raw: string, now: Date): Result<Month, "invalid_month"> {
  const text = normalizeMonthText(raw);
  const current = currentMonth(now);
  if (text === "") return ok(current);
  if (text === "anterior") return ok(addMonths(current, -1));
  let m = /^(\d{4})-(\d{1,2})$/.exec(text);
  if (m) {
    const mo = Number(m[2]);
    return mo >= 1 && mo <= 12 ? ok(`${m[1] ?? ""}-${pad(mo)}`) : err("invalid_month");
  }
  m = /^(\d{1,2})$/.exec(text);
  if (m) {
    const mo = Number(m[1]);
    if (mo < 1 || mo > 12) return err("invalid_month");
    const year = Number(current.slice(0, 4));
    const candidate = `${year}-${pad(mo)}`;
    return ok(candidate <= current ? candidate : `${year - 1}-${pad(mo)}`);
  }
  const idx = MONTH_NAMES.findIndex((n) => n === text);
  if (idx >= 0) return parseMonthArg(String(idx + 1), now);
  return err("invalid_month");
}

function normalizeMonthText(raw: string): string {
  return raw.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
}
