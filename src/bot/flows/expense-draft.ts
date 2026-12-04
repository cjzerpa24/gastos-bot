import { InlineKeyboard } from "grammy";
import { registerExpense } from "../../app/expenses/register-expense";
import { payOccurrence } from "../../app/recurring/recurring";
import { budgetAlertMessage } from "../../domain/budget";
import {
  byCode,
  findCategory,
  findPaymentMethod,
  STATUSES,
  type Catalog,
  type CatalogEntry,
  type LookupError,
  type Status,
} from "../../domain/catalog";
import { formatDate } from "../../domain/dates";
import { formatMoney, type Currency } from "../../domain/money";
import { looksLikeExpense, type ParsedExpense } from "../../domain/parse-expense";
import { clearFlow, setFlow, userCatalog, type BotContext } from "../context";
import { expenseConfirmation, noRateMessage } from "../format-expenses";
import { categoryKeyboard, confirmationKeyboard, methodKeyboard } from "../keyboards";
import { paidReply, payErrorText } from "../recurring-format";

export const DRAFT_FLOW = "expense_draft";

/** Draft step while the user confirms an old receipt date with the buttons (PLAN 8.6.4). */
export const RECEIPT_DATE_STEP = "receipt_date";

export const receiptDateKeyboard = () =>
  new InlineKeyboard()
    .text("✅ Es correcta", "rd:ok")
    .text("📅 Usar hoy", "rd:today")
    .row()
    .text("❌ Cancelar", "dx");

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
  /** Paying a recurring occurrence whose category or method left the catalog (PLAN 9.0). */
  occurrenceId?: number;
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
    ...(typeof d.occurrenceId === "number" ? { occurrenceId: d.occurrenceId } : {}),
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

export function draftPrompt(d: DraftData, catalog: Catalog): Prompt | null {
  const issues = {
    category: d.categoryInput ? issueOf(findCategory(d.categoryInput, catalog)) : null,
    method: d.methodInput ? issueOf(findPaymentMethod(d.methodInput, d.currency, catalog)) : null,
  };
  if (!d.category) {
    const c = choices("categoría", catalog.categories, issues.category, categoryKeyboard);
    return { text: `${header(d)}\n${c.question}`, keyboard: c.keyboard };
  }
  if (!d.method) {
    const m = choices("método de pago", catalog.methods, issues.method, methodKeyboard);
    const cat = byCode(catalog.categories, d.category)?.name ?? "";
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
): Promise<{ text: string; keyboard?: InlineKeyboard; alert?: string }> {
  const session = ctx.app.session;
  const catalog = await userCatalog(ctx);
  // An own item deleted while the draft was open no longer resolves: the draft expires.
  const category = d.category ? byCode(catalog.categories, d.category) : undefined;
  const method = d.method ? byCode(catalog.methods, d.method) : undefined;
  await clearFlow(ctx);
  if (!session || !category || !method)
    return { text: "⌛ El borrador venció. Envía el gasto de nuevo." };
  if (d.occurrenceId !== undefined) {
    const paid = await payOccurrence(ctx.app.deps, session.userId, d.occurrenceId, {
      amountCents: d.amountCents,
      spentOn: d.spentOn,
      category: category.name,
      paymentMethod: method.name,
    });
    if (!paid.ok) return { text: payErrorText(paid.error) };
    return paidReply(paid.value);
  }
  const r = await registerExpense(ctx.app.deps, session.userId, { ...d, category, method });
  if (!r.ok) return { text: noRateMessage(r.error.date) };
  const e = r.value.expense;
  return {
    text: expenseConfirmation(e, r.value.rate),
    keyboard: confirmationKeyboard(e.number, e.status === "Pagado"),
    ...(r.value.budgetAlert ? { alert: budgetAlertMessage(r.value.budgetAlert) } : {}),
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
  if (step === RECEIPT_DATE_STEP) {
    await ctx.reply("Elige una opción con los botones o escribe /cancelar.", {
      reply_markup: receiptDateKeyboard(),
    });
    return;
  }
  const raw = text.replace(/^[#@]/, "");
  const catalog = await userCatalog(ctx);
  if (step === "category") {
    const c = findCategory(raw, catalog);
    if (c.ok) d.category = c.value.code;
  } else {
    const m = findPaymentMethod(raw, d.currency, catalog);
    if (m.ok) d.method = m.value.code;
  }
  const prompt = draftPrompt(d, catalog);
  if (!prompt) {
    const done = await finalizeDraft(ctx, d);
    await ctx.reply(done.text, done.keyboard ? { reply_markup: done.keyboard } : {});
    if (done.alert) await ctx.reply(done.alert);
    return;
  }
  const changed = step === "category" ? d.category !== null : d.method !== null;
  await saveDraft(ctx, d);
  await ctx.reply(changed ? prompt.text : `Elige una opción con los botones o escribe /cancelar.`, {
    reply_markup: prompt.keyboard,
  });
}
