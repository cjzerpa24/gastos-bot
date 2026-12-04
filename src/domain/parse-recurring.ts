/**
 * One-line `/recurrente` (PLAN 9.2.6). Pure. Reuses the `/g` parser for the amount, currency,
 * description, category and method, and reads these extra tokens:
 *   mensual | quincenal | semanal | anual   frequency (required)
 *   dia=5 | dia=ultimo                      monthly day
 *   dias=15,ultimo                          semimonthly days (default 15 and último)
 *   dia=lunes                               weekly day
 *   fecha=15/01                             yearly day and month
 *   auto                                    register it alone (default: ask)
 *   aviso=1                                 notify 0–7 days before
 *   desde=15/01  hasta=31/12/2027           validity
 * `variable` instead of the amount means "ask the amount every time": `variable bs luz …`.
 */
import { normalize, type Catalog, type CatalogEntry } from "./catalog";
import { todayCaracas } from "./dates";
import type { Currency } from "./money";
import { formatAmountInput, parseExpense, type ExpenseParseError } from "./parse-expense";
import { isoWeekday, LAST_DAY, ruleError, type Frequency } from "./recurrence";
import { err, ok, type Result } from "./result";

export interface ParsedRecurring {
  description: string;
  category: string;
  paymentMethod: string;
  currency: Currency;
  /** null = variable amount. */
  amountCents: number | null;
  frequency: Frequency;
  dayOfMonth: number | null;
  secondDayOfMonth: number | null;
  weekday: number | null;
  monthOfYear: number | null;
  mode: "confirm" | "auto";
  remindDaysBefore: number;
  startDate: string;
  endDate: string | null;
}

export type RecurringParseError =
  | ExpenseParseError
  | { kind: "missing_frequency" }
  | { kind: "duplicate_frequency" }
  | { kind: "unsupported"; token: string }
  | { kind: "day"; frequency: Frequency; input: string }
  | { kind: "remind"; input: string }
  | { kind: "start_date"; input: string }
  | { kind: "end_date"; input: string }
  | { kind: "auto_variable" };

export const MAX_REMIND_DAYS = 7;

const FREQUENCY_WORDS: Record<string, Frequency> = {
  mensual: "monthly",
  quincenal: "semimonthly",
  semanal: "weekly",
  anual: "yearly",
};

export const WEEKDAY_NAMES = [
  "lunes",
  "martes",
  "miércoles",
  "jueves",
  "viernes",
  "sábado",
  "domingo",
] as const;

const pad = (n: number) => String(n).padStart(2, "0");

/** `5` → 5, `ultimo`/`último` → 0 (last day). */
export function parseDayOfMonth(raw: string): number | null {
  const t = normalize(raw);
  if (t === "ultimo") return LAST_DAY;
  if (!/^\d{1,2}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 31 ? n : null;
}

/** `lunes` → 1 … `domingo` → 7 (accents optional; 3-letter prefixes too: `mie`). */
export function parseWeekday(raw: string): number | null {
  const t = normalize(raw);
  if (t.length < 2) return null;
  const i = WEEKDAY_NAMES.findIndex((w) => normalize(w).startsWith(t));
  return i < 0 ? null : i + 1;
}

/** `15/01` → day 15, month 1 (a valid day of that month in a leap year; not "último"). */
export function parseDayMonth(raw: string): { day: number; month: number } | null {
  const m = /^(\d{1,2})[/-](\d{1,2})$/.exec(raw.trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12 || day < 1) return null;
  const max = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  return day <= max ? { day, month } : null;
}

/**
 * Validity dates: `YYYY-MM-DD`, `dd/mm/aaaa`, `hoy`, or `dd/mm` (the next such date from today:
 * a recurring expense starts or ends in the future, unlike an expense's `d=`).
 */
export function parseValidityDate(raw: string, today: string): string | null {
  const t = raw.trim().toLowerCase();
  if (t === "hoy") return today;
  const valid = (y: number, m: number, d: number) => {
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return valid(y, mo, d) ? `${String(y)}-${pad(mo)}-${pad(d)}` : null;
  }
  m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?$/.exec(t);
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  if (m[3]) {
    const y = Number(m[3]);
    return valid(y, mo, d) ? `${String(y)}-${pad(mo)}-${pad(d)}` : null;
  }
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    const iso = `${String(y)}-${pad(mo)}-${pad(d)}`;
    if (valid(y, mo, d) && iso >= today) return iso;
  }
  return null;
}

interface Extra {
  frequency: Frequency | null;
  dia: string | null;
  dias: string | null;
  fecha: string | null;
  auto: boolean;
  aviso: string | null;
  desde: string | null;
  hasta: string | null;
}

type KeyToken = "dia" | "dias" | "fecha" | "aviso" | "desde" | "hasta";
const KEY_TOKENS: readonly KeyToken[] = ["dia", "dias", "fecha", "aviso", "desde", "hasta"];

/** Takes the recurring tokens out; what is left goes to the `/g` parser. */
function splitTokens(
  tokens: readonly string[],
): Result<{ rest: string[]; extra: Extra }, RecurringParseError> {
  const extra: Extra = {
    frequency: null,
    dia: null,
    dias: null,
    fecha: null,
    auto: false,
    aviso: null,
    desde: null,
    hasta: null,
  };
  const rest: string[] = [];
  for (const tok of tokens) {
    const lower = normalize(tok);
    const freq = FREQUENCY_WORDS[lower];
    if (freq) {
      if (extra.frequency) return err({ kind: "duplicate_frequency" });
      extra.frequency = freq;
      continue;
    }
    if (lower === "auto") {
      extra.auto = true;
      continue;
    }
    const eq = lower.indexOf("=");
    const key = eq > 0 ? (lower.slice(0, eq) as KeyToken) : null;
    if (key && KEY_TOKENS.includes(key)) {
      if (extra[key] !== null) return err({ kind: "unsupported", token: `${key}=` });
      extra[key] = tok.slice(eq + 1);
      continue;
    }
    // An expense's date, rate, status or note make no sense on a template.
    if (/^(d|t)=/.test(lower) || tok.startsWith("!") || tok.startsWith("//")) {
      return err({ kind: "unsupported", token: tok.split("=")[0] ?? tok });
    }
    rest.push(tok);
  }
  return ok({ rest, extra });
}

export function parseRecurring(
  input: string,
  now: Date,
  catalog: Catalog,
): Result<ParsedRecurring, RecurringParseError> {
  const today = todayCaracas(now);
  const tokens = input.trim().split(/\s+/).filter(Boolean);
  // "variable bs luz …": parse with a placeholder amount and drop it afterwards.
  const variable = normalize(tokens[0] ?? "") === "variable";
  if (variable) tokens[0] = "1";
  const split = splitTokens(tokens);
  if (!split.ok) return split;
  const { rest, extra } = split.value;

  const p = parseExpense(rest.join(" "), now, today, { requireCategoryAndMethod: true, catalog });
  if (!p.ok) return p;
  const e = p.value;
  // requireCategoryAndMethod guarantees both.
  const category = e.category as CatalogEntry;
  const method = e.method as CatalogEntry;

  if (!extra.frequency) return err({ kind: "missing_frequency" });
  const frequency = extra.frequency;

  let startDate = today;
  if (extra.desde !== null) {
    const d = parseValidityDate(extra.desde, today);
    if (!d) return err({ kind: "start_date", input: extra.desde });
    startDate = d;
  }
  let endDate: string | null = null;
  if (extra.hasta !== null) {
    const d = parseValidityDate(extra.hasta, today);
    if (!d || d < startDate) return err({ kind: "end_date", input: extra.hasta });
    endDate = d;
  }

  let remindDaysBefore = 0;
  if (extra.aviso !== null) {
    const n = /^\d$/.test(extra.aviso) ? Number(extra.aviso) : -1;
    if (n < 0 || n > MAX_REMIND_DAYS) return err({ kind: "remind", input: extra.aviso });
    remindDaysBefore = n;
  }

  if (variable && extra.auto) return err({ kind: "auto_variable" });

  const rule = dayFields(frequency, extra, startDate);
  if (!rule.ok) return rule;

  const parsed: ParsedRecurring = {
    description: e.description,
    category: category.name,
    paymentMethod: method.name,
    currency: e.currency,
    amountCents: variable ? null : e.amountCents,
    frequency,
    ...rule.value,
    mode: extra.auto ? "auto" : "confirm",
    remindDaysBefore,
    startDate,
    endDate,
  };
  if (ruleError({ ...parsed, paused: false }) === "end_date") {
    return err({ kind: "end_date", input: extra.hasta ?? "" });
  }
  return ok(parsed);
}

type DayFields = Pick<
  ParsedRecurring,
  "dayOfMonth" | "secondDayOfMonth" | "weekday" | "monthOfYear"
>;

/** The day tokens for each frequency; missing ones default from the start date. */
function dayFields(
  frequency: Frequency,
  x: Extra,
  startDate: string,
): Result<DayFields, RecurringParseError> {
  const none: DayFields = {
    dayOfMonth: null,
    secondDayOfMonth: null,
    weekday: null,
    monthOfYear: null,
  };
  const bad = (input: string) => err({ kind: "day" as const, frequency, input });
  const startDay = Number(startDate.slice(8, 10));
  const startMonth = Number(startDate.slice(5, 7));
  switch (frequency) {
    case "monthly": {
      if (x.dias !== null || x.fecha !== null) return bad(x.dias ?? x.fecha ?? "");
      if (x.dia === null) return ok({ ...none, dayOfMonth: startDay });
      const d = parseDayOfMonth(x.dia);
      return d === null ? bad(x.dia) : ok({ ...none, dayOfMonth: d });
    }
    case "semimonthly": {
      if (x.dia !== null || x.fecha !== null) return bad(x.dia ?? x.fecha ?? "");
      if (x.dias === null) return ok({ ...none, dayOfMonth: 15, secondDayOfMonth: LAST_DAY });
      const [a, b, ...more] = x.dias.split(",");
      const d1 = parseDayOfMonth(a ?? "");
      const d2 = parseDayOfMonth(b ?? "");
      if (more.length || d1 === null || d2 === null || d1 === d2) return bad(x.dias);
      // Keep them in month order, "último" last.
      const [first, second] = d1 !== LAST_DAY && (d2 === LAST_DAY || d1 < d2) ? [d1, d2] : [d2, d1];
      return ok({ ...none, dayOfMonth: first, secondDayOfMonth: second });
    }
    case "weekly": {
      if (x.dias !== null || x.fecha !== null) return bad(x.dias ?? x.fecha ?? "");
      if (x.dia === null) return ok({ ...none, weekday: isoWeekday(startDate) });
      const w = parseWeekday(x.dia);
      return w === null ? bad(x.dia) : ok({ ...none, weekday: w });
    }
    case "yearly": {
      if (x.dias !== null || x.dia !== null) return bad(x.dias ?? x.dia ?? "");
      if (x.fecha === null) return ok({ ...none, dayOfMonth: startDay, monthOfYear: startMonth });
      const dm = parseDayMonth(x.fecha);
      return dm ? ok({ ...none, dayOfMonth: dm.day, monthOfYear: dm.month }) : bad(x.fecha);
    }
  }
}

/** Day tokens of a rule, for `recurringToLine`. */
function dayTokens(r: DayFields & { frequency: Frequency }): string[] {
  const day = (d: number | null) => (d === LAST_DAY ? "ultimo" : String(d));
  switch (r.frequency) {
    case "monthly":
      return [`dia=${day(r.dayOfMonth)}`];
    case "semimonthly":
      return [`dias=${day(r.dayOfMonth)},${day(r.secondDayOfMonth)}`];
    case "weekly":
      return [`dia=${normalize(WEEKDAY_NAMES[(r.weekday ?? 1) - 1] ?? "lunes")}`];
    case "yearly":
      return [`fecha=${pad(r.dayOfMonth ?? 1)}/${pad(r.monthOfYear ?? 1)}`];
  }
}

const FREQUENCY_WORD: Record<Frequency, string> = {
  monthly: "mensual",
  semimonthly: "quincenal",
  weekly: "semanal",
  yearly: "anual",
};

const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * The one-line form of a template, which `parseRecurring` reads back (for ✏️ Editar).
 * Category and method go as `#alias` / `@alias` so description words are never taken for them.
 */
export function recurringToLine(r: ParsedRecurring, catalog: Catalog): string {
  const alias = (entries: readonly CatalogEntry[], name: string) => {
    const e = entries.find((x) => x.name === name);
    return e?.aliases[0] ?? normalize(name).replace(/[^a-z0-9]/g, "");
  };
  const parts = [
    r.amountCents === null ? "variable" : formatAmountInput(r.amountCents),
    r.currency === "USD" ? "usd" : "bs",
    r.description,
    `#${alias(catalog.categories, r.category)}`,
    `@${alias(catalog.methods, r.paymentMethod)}`,
    FREQUENCY_WORD[r.frequency],
    ...dayTokens(r),
  ];
  if (r.mode === "auto") parts.push("auto");
  if (r.remindDaysBefore > 0) parts.push(`aviso=${String(r.remindDaysBefore)}`);
  parts.push(`desde=${ddmmyyyy(r.startDate)}`);
  if (r.endDate) parts.push(`hasta=${ddmmyyyy(r.endDate)}`);
  return parts.join(" ");
}
