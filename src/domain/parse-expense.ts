import {
  BASE_CATALOG,
  compactName,
  findCategory,
  findPaymentMethod,
  findStatus,
  normalize,
  type Catalog,
  type CatalogEntry,
  type LookupError,
  type Status,
} from "./catalog";
import { parseDate } from "./dates";
import type { Currency } from "./money";
import { parseAmount, parseRate, type AmountError } from "./parse-amount";
import { err, ok, type Result } from "./result";

export interface ParsedExpense {
  amountCents: number;
  currency: Currency;
  /** Explicit `t=` rate, if any. */
  rateMilli: number | null;
  /** `d=` date (YYYY-MM-DD) or today in Caracas. */
  spentOn: string;
  category: CatalogEntry | null;
  method: CatalogEntry | null;
  /** Lenient mode only: why `#…` did not resolve (for "¿Quisiste decir…?"). */
  categoryIssue: LookupError | null;
  /** Lenient mode only: why `@…` did not resolve. */
  methodIssue: LookupError | null;
  status: Status;
  description: string;
  note: string | null;
}

export type ExpenseParseError =
  | { kind: "missing_amount" }
  | { kind: "amount"; error: AmountError }
  | { kind: "missing_currency" }
  | { kind: "unknown_currency"; input: string }
  | { kind: "missing_description" }
  | { kind: "description_too_long" }
  | { kind: "duplicate"; token: "#" | "@" | "!" | "t=" | "d=" }
  | { kind: "empty_token"; token: "#" | "@" | "!" | "t=" | "d=" }
  | { kind: "category"; error: LookupError }
  | { kind: "method"; error: LookupError }
  | { kind: "status"; error: LookupError }
  | { kind: "invalid_date"; input: string }
  | { kind: "rate"; error: AmountError }
  | { kind: "missing_category" }
  | { kind: "missing_method" };

const CURRENCY_WORDS: Record<string, Currency> = {
  usd: "USD",
  $: "USD",
  dolar: "USD",
  dolares: "USD",
  ves: "VES",
  bs: "VES",
  "bs.": "VES",
  bss: "VES",
  bolivar: "VES",
  bolivares: "VES",
};

export const MAX_DESCRIPTION = 200;
export const MAX_NOTE = 500;

export interface ParseOptions {
  /** PLAN §5 phase 2: `#` and `@` are mandatory. From phase 3 a draft asks for them. */
  requireCategoryAndMethod: boolean;
  /** The user's catalog (base items minus hidden, plus their own). Defaults to the base lists. */
  catalog?: Catalog;
}

function currencyOf(word: string): Currency | undefined {
  return CURRENCY_WORDS[normalize(word)];
}

/** Longest run of words that can name a category or method ("tarjeta de crédito"). */
const MAX_PHRASE_WORDS = 3;

interface Detected {
  entry: CatalogEntry;
  words: string[];
}

/**
 * Finds the LAST run of 1–3 whole words that names an entry (exact alias or full name, ignoring
 * case, accents and punctuation; no prefixes) and removes it from `words`.
 */
function detect(
  words: string[],
  match: (key: string) => CatalogEntry | undefined,
): Detected | null {
  for (let end = words.length; end > 0; end--) {
    for (let len = Math.min(MAX_PHRASE_WORDS, end); len >= 1; len--) {
      const start = end - len;
      const key = compactName(words.slice(start, end).join(" "));
      const entry = key ? match(key) : undefined;
      if (entry) return { entry, words: words.splice(start, len) };
    }
  }
  return null;
}

function exactEntry(entries: readonly CatalogEntry[], key: string): CatalogEntry | undefined {
  return entries.find((e) => e.aliases.includes(key) || compactName(e.name) === key);
}

/** Splits `25usd`, `$25`, `25$`, `12.000bs` into amount and currency parts. */
function splitAmountToken(
  token: string,
): { number: string; prefix: string; suffix: string } | null {
  const m = /^(\$?)([+-]?[\d.,]+)(\S*)$/.exec(token);
  if (!m?.[2] || !/\d/.test(m[2])) return null;
  return { prefix: m[1] ?? "", number: m[2], suffix: m[3] ?? "" };
}

/**
 * Reads `<monto>[moneda]` at the start of `tokens`: `25`, `25 usd`, `$25`, `25$`, `12.000bs`.
 * `currency` is null when not written; `next` is the index of the first unread token.
 */
function readAmount(
  tokens: readonly string[],
): Result<{ amountCents: number; currency: Currency | null; next: number }, ExpenseParseError> {
  let i = 0;
  let first = tokens[i] ?? "";
  let prefixDollar = false;
  if (first === "$") {
    prefixDollar = true;
    i++;
    first = tokens[i] ?? "";
  }
  const amountParts = splitAmountToken(first);
  if (!amountParts) return err({ kind: "missing_amount" });
  i++;
  const amount = parseAmount(amountParts.number);
  if (!amount.ok) return err({ kind: "amount", error: amount.error });

  let currency: Currency | null = prefixDollar || amountParts.prefix === "$" ? "USD" : null;
  if (amountParts.suffix) {
    const c = currencyOf(amountParts.suffix);
    if (!c) return err({ kind: "unknown_currency", input: amountParts.suffix });
    if (currency && c !== currency) return err({ kind: "unknown_currency", input: first });
    currency = c;
  }
  if (!currency) {
    const next = tokens[i];
    const c = next ? currencyOf(next) : undefined;
    if (c) {
      currency = c;
      i++;
    }
  }
  return ok({ amountCents: amount.value, currency, next: i });
}

/** Step-by-step entry (menu "➕ Nuevo gasto"): the amount, its currency if any, and the rest. */
export function parseAmountInput(
  text: string,
): Result<{ amountCents: number; currency: Currency | null; rest: string }, ExpenseParseError> {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const r = readAmount(tokens);
  if (!r.ok) return r;
  return ok({
    amountCents: r.value.amountCents,
    currency: r.value.currency,
    rest: tokens.slice(r.value.next).join(" "),
  });
}

/** Cents as text that `parseExpense` reads back exactly: `2500` → `25.00`. */
export function formatAmountInput(cents: number): string {
  return `${String(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`;
}

/**
 * Parses the text after `/g`:
 * `<monto><moneda> [t=tasa] [d=fecha] [#categoria] [@metodo] [!estado] <descripción...> [// nota]`
 * The category and method can also be written as plain words (`42.50 usd fibex internet pm`).
 */
export function parseExpense(
  input: string,
  now: Date,
  today: string,
  opts: ParseOptions = { requireCategoryAndMethod: true },
): Result<ParsedExpense, ExpenseParseError> {
  let text = input.trim();
  let note: string | null = null;
  const noteMatch = /(^|\s)\/\/(.*)$/s.exec(text);
  if (noteMatch) {
    note = (noteMatch[2] ?? "").trim().slice(0, MAX_NOTE) || null;
    text = text.slice(0, noteMatch.index).trim();
  }

  const tokens = text.split(/\s+/).filter(Boolean);
  const head = readAmount(tokens);
  if (!head.ok) return head;
  const { amountCents } = head.value;
  let i = head.value.next;
  let currency = head.value.currency;
  if (!currency) {
    const next = tokens[i];
    const c = next ? currencyOf(next) : undefined;
    if (!c) return err({ kind: "missing_currency" });
    currency = c;
    i++;
  }

  // --- tokens
  let rateMilli: number | null = null;
  let spentOn: string | null = null;
  let categoryRaw: string | null = null;
  let methodRaw: string | null = null;
  let statusRaw: string | null = null;
  const words: string[] = [];

  for (; i < tokens.length; i++) {
    const tok = tokens[i] ?? "";
    const lower = tok.toLowerCase();
    if (lower.startsWith("t=")) {
      if (rateMilli !== null) return err({ kind: "duplicate", token: "t=" });
      const v = tok.slice(2);
      if (!v) return err({ kind: "empty_token", token: "t=" });
      const r = parseRate(v);
      if (!r.ok) return err({ kind: "rate", error: r.error });
      rateMilli = r.value;
    } else if (lower.startsWith("d=")) {
      if (spentOn !== null) return err({ kind: "duplicate", token: "d=" });
      const v = tok.slice(2);
      if (!v) return err({ kind: "empty_token", token: "d=" });
      const d = parseDate(v, now);
      if (!d.ok) return err({ kind: "invalid_date", input: v });
      spentOn = d.value;
    } else if (tok.startsWith("#")) {
      if (categoryRaw !== null) return err({ kind: "duplicate", token: "#" });
      categoryRaw = tok.slice(1);
      if (!categoryRaw) return err({ kind: "empty_token", token: "#" });
    } else if (tok.startsWith("@")) {
      if (methodRaw !== null) return err({ kind: "duplicate", token: "@" });
      methodRaw = tok.slice(1);
      if (!methodRaw) return err({ kind: "empty_token", token: "@" });
    } else if (tok.startsWith("!")) {
      if (statusRaw !== null) return err({ kind: "duplicate", token: "!" });
      statusRaw = tok.slice(1);
      if (!statusRaw) return err({ kind: "empty_token", token: "!" });
    } else {
      words.push(tok);
    }
  }

  // Category and method may also be plain words (no # or @): detect them when not explicit.
  // Methods first, so "zelle personal" is not split into a method and a category.
  const catalog = opts.catalog ?? BASE_CATALOG;
  const cur = currency;
  const methodByWord = (key: string): CatalogEntry | undefined => {
    if (key !== "efectivo") return exactEntry(catalog.methods, key);
    const r = findPaymentMethod(key, cur, catalog); // Efectivo USD or VES by currency
    return r.ok ? r.value : undefined;
  };
  const detectedMethod = methodRaw === null ? detect(words, methodByWord) : null;
  const detectedCategory =
    categoryRaw === null ? detect(words, (key) => exactEntry(catalog.categories, key)) : null;
  // "/g 50 usd mercado pm": the category word is also the description.
  if (!words.length) words.push(...(detectedCategory?.words ?? detectedMethod?.words ?? []));

  const description = words.join(" ");
  if (!description) return err({ kind: "missing_description" });
  if (description.length > MAX_DESCRIPTION) return err({ kind: "description_too_long" });

  const strict = opts.requireCategoryAndMethod;
  let category: CatalogEntry | null = detectedCategory?.entry ?? null;
  let categoryIssue: LookupError | null = null;
  if (categoryRaw !== null) {
    const c = findCategory(categoryRaw, opts.catalog);
    if (c.ok) category = c.value;
    else if (strict) return err({ kind: "category", error: c.error });
    else categoryIssue = c.error;
  }
  let method: CatalogEntry | null = detectedMethod?.entry ?? null;
  let methodIssue: LookupError | null = null;
  if (methodRaw !== null) {
    const m = findPaymentMethod(methodRaw, currency, opts.catalog);
    if (m.ok) method = m.value;
    else if (strict) return err({ kind: "method", error: m.error });
    else methodIssue = m.error;
  }
  let status: Status = "Pagado";
  if (statusRaw !== null) {
    const s = findStatus(statusRaw);
    if (!s.ok) return err({ kind: "status", error: s.error });
    status = s.value;
  }

  if (opts.requireCategoryAndMethod) {
    if (!category) return err({ kind: "missing_category" });
    if (!method) return err({ kind: "missing_method" });
  }

  return ok({
    amountCents,
    currency,
    rateMilli,
    spentOn: spentOn ?? today,
    category,
    method,
    categoryIssue,
    methodIssue,
    status,
    description,
    note,
  });
}

/** True when a free-text message looks like an expense (starts with a number). */
export function looksLikeExpense(text: string): boolean {
  return /^\$?\s?\d/.test(text.trim());
}
