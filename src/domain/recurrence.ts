/** Recurrence rules for recurring expenses (PLAN 9.0, 9.2.2). Pure; dates are `YYYY-MM-DD`. */
import { addDays } from "./dates";

export type Frequency = "monthly" | "semimonthly" | "weekly" | "yearly";
export const FREQUENCIES: readonly Frequency[] = ["monthly", "semimonthly", "weekly", "yearly"];

/** Day 0 means "the last day of the month". */
export const LAST_DAY = 0;

export interface RecurrenceRule {
  frequency: Frequency;
  /** monthly, yearly, and the first day of semimonthly: 1–31 or 0 (last). */
  dayOfMonth: number | null;
  /** semimonthly: 1–31 or 0 (last). */
  secondDayOfMonth: number | null;
  /** weekly: 1 = Monday … 7 = Sunday. */
  weekday: number | null;
  /** yearly: 1–12. */
  monthOfYear: number | null;
  startDate: string;
  endDate: string | null;
  paused: boolean;
}

/** Overdue occurrences are generated up to this many days back (cron missed a day). */
export const MAX_CATCHUP_DAYS = 31;
/** `nextOccurrence` looks at most this far ahead (a yearly rule always matches within it). */
const LOOKAHEAD_DAYS = 400;

const parts = (date: string) => ({
  y: Number(date.slice(0, 4)),
  m: Number(date.slice(5, 7)),
  d: Number(date.slice(8, 10)),
});

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string): number {
  const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
  return wd === 0 ? 7 : wd;
}

/** The actual day in that month: 0 → last day, 29–31 → last day when the month is shorter. */
function effectiveDay(day: number, year: number, month: number): number {
  const last = daysInMonth(year, month);
  return day === LAST_DAY ? last : Math.min(day, last);
}

/** Whether the rule falls on `date` (ignores start/end/paused). */
export function matchesDate(rule: RecurrenceRule, date: string): boolean {
  const { y, m, d } = parts(date);
  switch (rule.frequency) {
    case "monthly":
      return rule.dayOfMonth !== null && d === effectiveDay(rule.dayOfMonth, y, m);
    case "semimonthly":
      return [rule.dayOfMonth, rule.secondDayOfMonth].some(
        (day) => day !== null && d === effectiveDay(day, y, m),
      );
    case "weekly":
      return rule.weekday !== null && isoWeekday(date) === rule.weekday;
    case "yearly":
      return (
        rule.monthOfYear === m &&
        rule.dayOfMonth !== null &&
        d === effectiveDay(rule.dayOfMonth, y, m)
      );
  }
}

/** Dates of the rule with `from <= date <= to`, within its start/end; none when paused. */
export function occurrencesBetween(rule: RecurrenceRule, from: string, to: string): string[] {
  if (rule.paused) return [];
  const start = from > rule.startDate ? from : rule.startDate;
  const end = rule.endDate && rule.endDate < to ? rule.endDate : to;
  const out: string[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) {
    if (matchesDate(rule, date)) out.push(date);
  }
  return out;
}

/** First date of the rule strictly after `after`, or null (paused, ended, or none ahead). */
export function nextOccurrence(rule: RecurrenceRule, after: string): string | null {
  return occurrencesBetween(rule, addDays(after, 1), addDays(after, LOOKAHEAD_DAYS))[0] ?? null;
}

/** Validation of a rule's fields for its frequency. */
export function ruleError(rule: RecurrenceRule): string | null {
  const day = (v: number | null) => v !== null && Number.isInteger(v) && v >= 0 && v <= 31;
  switch (rule.frequency) {
    case "monthly":
      if (!day(rule.dayOfMonth)) return "day";
      break;
    case "semimonthly":
      if (!day(rule.dayOfMonth) || !day(rule.secondDayOfMonth)) return "day";
      if (rule.dayOfMonth === rule.secondDayOfMonth) return "day";
      break;
    case "weekly":
      if (
        rule.weekday === null ||
        !Number.isInteger(rule.weekday) ||
        rule.weekday < 1 ||
        rule.weekday > 7
      )
        return "weekday";
      break;
    case "yearly":
      if (!day(rule.dayOfMonth) || rule.dayOfMonth === LAST_DAY) return "day";
      if (rule.monthOfYear === null || rule.monthOfYear < 1 || rule.monthOfYear > 12)
        return "month";
      if ((rule.dayOfMonth ?? 0) > daysInMonth(2024, rule.monthOfYear)) return "day";
      break;
  }
  if (rule.endDate !== null && rule.endDate < rule.startDate) return "end_date";
  return null;
}

/** Approximate occurrences per month, for the budget check (PLAN 9.2.11). */
export function perMonthFactor(frequency: Frequency): number {
  return { monthly: 1, semimonthly: 2, weekly: 52 / 12, yearly: 1 / 12 }[frequency];
}
