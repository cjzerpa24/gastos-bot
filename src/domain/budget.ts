import {
  findCategory,
  normalize,
  type Catalog,
  type CatalogEntry,
  type LookupError,
} from "./catalog";
import { monthName, type Month } from "./dates";
import { formatUsd } from "./money";
import { parseAmount } from "./parse-amount";
import type { SummaryInputRow } from "./summary";
import { err, ok, type Result } from "./result";

/**
 * Monthly budgets per category (PLAN 6.3), always in USD cents: every expense has its USD
 * amount (VES expenses need a rate), so spending can always be compared.
 */

export const BUDGET_THRESHOLDS = [80, 100] as const;
export type BudgetThreshold = (typeof BUDGET_THRESHOLDS)[number];

/** $1,000,000.00 — a sanity cap for typos. */
export const MAX_BUDGET_CENTS = 100_000_000;

/** Whole percent spent (floor), e.g. 79.9 % → 79 so the 80 % alert and the bar agree. */
export function budgetPercent(spentCents: number, limitCents: number): number {
  return Math.floor((spentCents * 100) / limitCents);
}

/**
 * The highest threshold crossed when spending goes from `before` to `after`
 * (`before < t% ≤ after`), or null. Integer math only.
 */
export function crossedThreshold(
  beforeCents: number,
  afterCents: number,
  limitCents: number,
): BudgetThreshold | null {
  let crossed: BudgetThreshold | null = null;
  for (const t of BUDGET_THRESHOLDS) {
    if (beforeCents * 100 < t * limitCents && afterCents * 100 >= t * limitCents) crossed = t;
  }
  return crossed;
}

export const budgetIcon = (percent: number) =>
  percent >= 100 ? "🔴" : percent >= 80 ? "🟡" : "🟢";

/** Ten-cell bar, full at 100 % or more. */
export function progressBar(percent: number, width = 10): string {
  const full = Math.min(width, Math.max(0, Math.floor((percent * width) / 100)));
  return "▓".repeat(full) + "░".repeat(width - full);
}

export interface BudgetLine {
  category: string;
  limitCents: number;
  spentCents: number;
}

export function budgetLineText(l: BudgetLine): string {
  const p = budgetPercent(l.spentCents, l.limitCents);
  const left = l.limitCents - l.spentCents;
  const tail = left >= 0 ? `quedan ${formatUsd(left)}` : `te pasaste ${formatUsd(-left)}`;
  return (
    `${budgetIcon(p)} ${l.category}\n` +
    `   ${progressBar(p)} ${p} % · ${formatUsd(l.spentCents)} de ${formatUsd(l.limitCents)} · ${tail}`
  );
}

/**
 * Spending of the month per budgeted category (non-voided rows), most used first.
 * `rows` must already be the user's rows of one month.
 */
export function budgetLines(
  budgets: readonly { category: string; amountUsdCents: number }[],
  rows: readonly SummaryInputRow[],
): BudgetLine[] {
  if (budgets.length === 0) return [];
  const spent = new Map<string, number>();
  for (const r of rows) {
    if (r.status !== "Anulado") {
      spent.set(r.category, (spent.get(r.category) ?? 0) + (r.amountUsdCents ?? 0));
    }
  }
  return budgets
    .map((b) => ({
      category: b.category,
      limitCents: b.amountUsdCents,
      spentCents: spent.get(b.category) ?? 0,
    }))
    .sort(
      (a, b) =>
        b.spentCents * a.limitCents - a.spentCents * b.limitCents ||
        a.category.localeCompare(b.category),
    );
}

/** One short line per budget for `/resumen`: `• 🟡 Alimentación $245.00 de $300.00 (81 %)`. */
export function budgetSummaryLine(l: BudgetLine): string {
  const p = budgetPercent(l.spentCents, l.limitCents);
  return `• ${budgetIcon(p)} ${l.category}  ${formatUsd(l.spentCents)} de ${formatUsd(l.limitCents)} (${p} %)`;
}

export interface BudgetAlert extends BudgetLine {
  threshold: BudgetThreshold;
  month: Month;
}

export function budgetAlertMessage(a: BudgetAlert): string {
  const p = budgetPercent(a.spentCents, a.limitCents);
  const amounts = `${formatUsd(a.spentCents)} de ${formatUsd(a.limitCents)} (${p} %)`;
  const month = monthName(a.month);
  return a.threshold === 100
    ? `🔴 Llegaste al presupuesto de ${a.category} de ${month}: ${amounts}.`
    : `🟡 Vas por el ${a.threshold} % del presupuesto de ${a.category} de ${month}: ${amounts}.`;
}

// ---------- `/presupuesto <categoría> <monto>`

export type BudgetArgs =
  | { action: "set"; category: CatalogEntry; amountCents: number }
  | { action: "remove"; category: CatalogEntry | null; name: string };

export type BudgetArgsError =
  | { kind: "missing" }
  | { kind: "usd_only" }
  | { kind: "invalid_amount" }
  | { kind: "too_large" }
  | { kind: "category"; error: LookupError };

const REMOVE_WORDS = new Set(["borrar", "quitar", "eliminar"]);
const USD_WORDS = new Set(["usd", "$", "dolar", "dolares"]);
const VES_WORDS = new Set(["bs", "bs.", "ves", "bolivares"]);

/** Budget amount in USD: `300`, `$300`, `300$`, `300usd`, `1.500,50`. `0` means remove. */
export function parseBudgetAmount(raw: string): Result<number, "invalid" | "usd_only"> {
  const t = normalize(raw).replace(/\s+/g, "");
  if (/(bs\.?|ves|bolivares)$/.test(t)) return err("usd_only");
  const num = t.replace(/^\$/, "").replace(/(\$|usd|dolares|dolar)$/, "");
  if (/^0+([.,]0+)?$/.test(num)) return ok(0);
  const r = parseAmount(num);
  return r.ok ? ok(r.value) : err("invalid");
}

/**
 * `comida 300`, `300 comida`, `Transporte / Vehículo 120 usd`, `comida 0`, `borrar comida`.
 * For removals the name is kept even when it no longer resolves (a deleted own category).
 */
export function parseBudgetArgs(
  text: string,
  catalog: Catalog,
): Result<BudgetArgs, BudgetArgsError> {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return err({ kind: "missing" });

  const first = normalize(tokens[0] ?? "");
  if (REMOVE_WORDS.has(first)) {
    const name = tokens.slice(1).join(" ");
    if (!name) return err({ kind: "missing" });
    const c = findCategory(name, catalog);
    return ok({ action: "remove", category: c.ok ? c.value : null, name });
  }

  if (tokens.some((t) => VES_WORDS.has(normalize(t)))) return err({ kind: "usd_only" });
  const rest = tokens.filter((t) => !USD_WORDS.has(normalize(t)));
  // The amount is the first or the last token that looks like a number.
  const isNumberish = (t: string | undefined) => t !== undefined && /\d/.test(t);
  const idx = isNumberish(rest.at(-1)) ? rest.length - 1 : isNumberish(rest[0]) ? 0 : -1;
  if (idx < 0) return err({ kind: "missing" });
  const amount = parseBudgetAmount(rest[idx] ?? "");
  if (!amount.ok) return err({ kind: amount.error === "usd_only" ? "usd_only" : "invalid_amount" });
  if (amount.value > MAX_BUDGET_CENTS) return err({ kind: "too_large" });

  const name = rest.filter((_, i) => i !== idx).join(" ");
  if (!name) return err({ kind: "missing" });
  const c = findCategory(name, catalog);
  if (!c.ok) return err({ kind: "category", error: c.error });
  return ok(
    amount.value === 0
      ? { action: "remove", category: c.value, name: c.value.name }
      : { action: "set", category: c.value, amountCents: amount.value },
  );
}
