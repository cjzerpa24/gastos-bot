import type { InlineKeyboard } from "grammy";
import { registerExpense } from "../../app/expenses/register-expense";
import {
  byCode,
  CATEGORIES,
  findCategory,
  findPaymentMethod,
  PAYMENT_METHODS,
  STATUSES,
  type CatalogEntry,
  type LookupError,
  type Status,
} from "../../domain/catalog";
import { formatDate } from "../../domain/dates";
import { formatMoney, type Currency } from "../../domain/money";
import { looksLikeExpense, type ParsedExpense } from "../../domain/parse-expense";
import { clearFlow, setFlow, type BotContext } from "../context";
import { expenseConfirmation, noRateMessage } from "../format-expenses";
import { categoryKeyboard, confirmationKeyboard, methodKeyboard } from "../keyboards";

export const DRAFT_FLOW = "expense_draft";

/** What is stored in `conversations.data` while the user picks category/method. */
export interface DraftData {
  amountCents: number;
  currency: Currency;
  rateMilli: number | null;
  spentOn: string;
  status: Status;
  description: string;
  note: string | null;
  category: string | null; // catalog code
  method: string | null; // catalog code
  /** Raw `#…` / `@…` text that did not resolve, to suggest alternatives later. */
  categoryInput: string | null;
  methodInput: string | null;
}

export function toDraftData(p: ParsedExpense): DraftData {
  return {
    amountCents: p.amountCents,
    currency: p.currency,
    rateMilli: p.rateMilli,
    spentOn: p.spentOn,
    status: p.status,
    description: p.description,
    note: p.note,
    category: p.category?.code ?? null,
    method: p.method?.code ?? null,
    categoryInput: p.categoryIssue?.input ?? null,
    methodInput: p.methodIssue?.input ?? null,
  };
}

export function parseDraftData(raw: Record<string, unknown>): DraftData | null {
  const d = raw as Partial<DraftData>;
  if (
    typeof d.amountCents !== "number" ||
    (d.currency !== "USD" && d.currency !== "VES") ||
    typeof d.spentOn !== "string" ||
    typeof d.description !== "string" ||
    !STATUSES.includes(d.status as Status)
  ) {
    return null;
  }
  return {
    amountCents: d.amountCents,
    currency: d.currency,
    rateMilli: typeof d.rateMilli === "number" ? d.rateMilli : null,
    spentOn: d.spentOn,
    status: d.status as Status,
    description: d.description,
    note: typeof d.note === "string" ? d.note : null,
    category: typeof d.category === "string" ? d.category : null,
    method: typeof d.method === "string" ? d.method : null,
    categoryInput: typeof d.categoryInput === "string" ? d.categoryInput : null,
    methodInput: typeof d.methodInput === "string" ? d.methodInput : null,
  };
}

function header(d: DraftData): string {
  return `🧾 ${formatMoney(d.amountCents, d.currency)} · ${d.description} · ${formatDate(d.spentOn)}`;
}

interface Prompt {
  text: string;
  keyboard: InlineKeyboard;
}

function choices(
  what: "categoría" | "método de pago",
  all: readonly CatalogEntry[],
  issue: LookupError | null,
  makeKb: (entries: readonly CatalogEntry[], partial: boolean) => InlineKeyboard,
): { question: string; keyboard: InlineKeyboard } {
  const plain = what === "categoría" ? "¿Qué categoría?" : "¿Con qué pagaste?";
  if (issue?.kind === "unknown" && issue.suggestions.length) {
    return {
      question: `No conozco “${issue.input}”. ¿Quisiste decir…?`,
      keyboard: makeKb(issue.suggestions, true),
    };
  }
  if (issue?.kind === "ambiguous") {
    return {
      question: `“${issue.input}” puede ser varias opciones. ¿Cuál?`,
      keyboard: makeKb(issue.candidates, true),
    };
  }
  if (issue?.kind === "unknown") {
    return { question: `No conozco “${issue.input}”. ${plain}`, keyboard: makeKb(all, false) };
  }
  return { question: plain, keyboard: makeKb(all, false) };
}

function issueOf(r: { ok: true } | { ok: false; error: LookupError }): LookupError | null {
  return r.ok ? null : r.error;
}

export function draftPrompt(d: DraftData): Prompt | null {
  const issues = {
    category: d.categoryInput ? issueOf(findCategory(d.categoryInput)) : null,
    method: d.methodInput ? issueOf(findPaymentMethod(d.methodInput, d.currency)) : null,
  };
  if (!d.category) {
    const c = choices("categoría", CATEGORIES, issues.category, categoryKeyboard);
    return { text: `${header(d)}\n${c.question}`, keyboard: c.keyboard };
  }
  if (!d.method) {
    const m = choices("método de pago", PAYMENT_METHODS, issues.method, methodKeyboard);
    const cat = byCode(CATEGORIES, d.category)?.name ?? "";
    return { text: `${header(d)} · ${cat}\n${m.question}`, keyboard: m.keyboard };
  }
  return null;
}

/** Persists the draft and returns the prompt to show, or null if it is complete. */
export async function saveDraft(ctx: BotContext, d: DraftData): Promise<void> {
  await setFlow(ctx, DRAFT_FLOW, d.category ? "method" : "category", { ...d });
}

/** Registers a complete draft. Returns the confirmation text + keyboard, or an error text. */
export async function finalizeDraft(
  ctx: BotContext,
  d: DraftData,
): Promise<{ text: string; keyboard?: InlineKeyboard }> {
  const session = ctx.app.session;
  const category = d.category ? byCode(CATEGORIES, d.category) : undefined;
  const method = d.method ? byCode(PAYMENT_METHODS, d.method) : undefined;
  await clearFlow(ctx);
  if (!session || !category || !method)
    return { text: "⌛ El borrador venció. Envía el gasto de nuevo." };
  const r = await registerExpense(ctx.app.deps, session.userId, { ...d, category, method });
  if (!r.ok) return { text: noRateMessage(r.error.date) };
  const e = r.value.expense;
  return {
    text: expenseConfirmation(e, r.value.rate),
    keyboard: confirmationKeyboard(e.id, e.status === "Pagado"),
  };
}

/** Text typed while a draft waits for a choice: accept a catalog name, or a new expense. */
export async function handleDraftStep(
  ctx: BotContext,
  step: string,
  data: Record<string, unknown>,
  startExpense: (ctx: BotContext, text: string) => Promise<void>,
): Promise<void> {
  const text = ctx.message?.text ?? "";
  const d = parseDraftData(data);
  if (!d || looksLikeExpense(text)) {
    await clearFlow(ctx);
    if (looksLikeExpense(text)) await startExpense(ctx, text);
    return;
  }
  const raw = text.replace(/^[#@]/, "");
  if (step === "category") {
    const c = findCategory(raw);
    if (c.ok) d.category = c.value.code;
  } else {
    const m = findPaymentMethod(raw, d.currency);
    if (m.ok) d.method = m.value.code;
  }
  const prompt = draftPrompt(d);
  if (!prompt) {
    const done = await finalizeDraft(ctx, d);
    await ctx.reply(done.text, done.keyboard ? { reply_markup: done.keyboard } : {});
    return;
  }
  const changed = step === "category" ? d.category !== null : d.method !== null;
  await saveDraft(ctx, d);
  await ctx.reply(changed ? prompt.text : `Elige una opción con los botones o escribe /cancelar.`, {
    reply_markup: prompt.keyboard,
  });
}
