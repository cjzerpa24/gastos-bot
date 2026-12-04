import type { Bot } from "grammy";
import {
  createRecurring,
  deleteRecurring,
  listRecurring,
  MAX_DESCRIPTION,
  payOccurrence,
  setRecurringPaused,
  skipOccurrence,
  updateRecurring,
  type BudgetWarning,
  type RecurringInput,
} from "../../app/recurring/recurring";
import type { RecurringRecord } from "../../app/ports";
import {
  byCode,
  byName,
  findCategory,
  findPaymentMethod,
  type Catalog,
} from "../../domain/catalog";
import { addDays, parseDate, todayCaracas } from "../../domain/dates";
import type { Currency } from "../../domain/money";
import { parseAmount } from "../../domain/parse-amount";
import { parseAmountInput } from "../../domain/parse-expense";
import {
  parseDayMonth,
  parseDayOfMonth,
  parseRecurring,
  parseWeekday,
  recurringToLine,
} from "../../domain/parse-recurring";
import { LAST_DAY, nextOccurrence, type Frequency } from "../../domain/recurrence";
import { clearFlow, setFlow, userCatalog, type BotContext } from "../context";
import { draftPrompt, saveDraft, type DraftData } from "../flows/expense-draft";
import {
  budgetWarningText,
  deleteConfirmKeyboard,
  deleteConfirmText,
  msgWizard,
  noPendingText,
  occurrenceKeyboard,
  occurrenceLine,
  paidReply,
  payErrorText,
  RC,
  recurringDetail,
  recurringErrorText,
  recurringList,
  recurringParseErrorText,
  skippedText,
  templateKeyboard,
  templateView,
  wizardKeyboards,
} from "../recurring-format";
import { commandArgs } from "./expenses";

/** Gastos recurrentes in the bot (PLAN 9.2.6). */

export const RECURRING_WIZARD_FLOW = "recurring_wizard";
export const RECURRING_EDIT_FLOW = "recurring_edit";
export const RECURRING_PAY_FLOW = "recurring_pay";

/** Pending occurrences shown by 📋 Por pagar (one message each). */
const PENDING_LIST_MAX = 10;

// ---------- one line, or the wizard

/** `/recurrente [línea]` */
export async function recurringCommand(ctx: BotContext): Promise<void> {
  const text = commandArgs(ctx);
  if (!text) {
    await startWizard(ctx);
    return;
  }
  // During ✏️ Editar, a line sent with the command in front still edits that template.
  const conv = ctx.app.conversation;
  const editing = conv?.flow === RECURRING_EDIT_FLOW && typeof conv.data.id === "number";
  await saveFromLine(ctx, text, editing ? (conv.data.id as number) : null);
}

async function saveFromLine(ctx: BotContext, text: string, id: number | null): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const parsed = parseRecurring(text, ctx.app.deps.now(), await userCatalog(ctx));
  if (!parsed.ok) {
    await ctx.reply(recurringParseErrorText(parsed.error));
    return;
  }
  const r =
    id === null
      ? await createRecurring(ctx.app.deps, session.userId, parsed.value)
      : await updateRecurring(ctx.app.deps, session.userId, id, parsed.value);
  if (id !== null) await clearFlow(ctx);
  if (!r.ok) {
    await ctx.reply(recurringErrorText(r.error));
    return;
  }
  await replySaved(ctx, r.value, id === null ? msgWizard.saved : msgWizard.updated);
}

async function replySaved(
  ctx: BotContext,
  saved: { recurring: RecurringRecord; warning: BudgetWarning | null },
  lead: string,
): Promise<void> {
  const t = saved.recurring;
  const next = nextOccurrence(t, addDays(todayCaracas(ctx.app.deps.now()), -1));
  await ctx.reply(`${lead}\n\n${templateView(t, next)}`, {
    reply_markup: templateKeyboard(t),
  });
  if (saved.warning) await ctx.reply(budgetWarningText(saved.warning));
}

// ---------- wizard

/** What the wizard has collected so far (stored in `conversations.data`). */
interface WizardData {
  description?: string;
  /** null = variable. */
  amountCents?: number | null;
  currency?: Currency;
  category?: string; // catalog code
  method?: string; // catalog code
  frequency?: Frequency;
  dayOfMonth?: number | null;
  secondDayOfMonth?: number | null;
  weekday?: number | null;
  monthOfYear?: number | null;
  dayDone?: boolean;
  mode?: "confirm" | "auto";
  remindDaysBefore?: number;
}

type WizardStep =
  | "description"
  | "amount"
  | "currency"
  | "category"
  | "method"
  | "frequency"
  | "day"
  | "mode"
  | "remind"
  | "confirm";

function nextStep(d: WizardData): WizardStep {
  if (d.description === undefined) return "description";
  if (d.amountCents === undefined) return "amount";
  if (d.currency === undefined) return "currency";
  if (d.category === undefined) return "category";
  if (d.method === undefined) return "method";
  if (d.frequency === undefined) return "frequency";
  if (!d.dayDone) return "day";
  if (d.mode === undefined) return "mode";
  if (d.remindDaysBefore === undefined) return "remind";
  return "confirm";
}

function toInput(d: WizardData, catalog: Catalog, today: string): RecurringInput | null {
  const category = d.category ? byCode(catalog.categories, d.category) : undefined;
  const method = d.method ? byCode(catalog.methods, d.method) : undefined;
  if (
    !d.description ||
    d.amountCents === undefined ||
    !d.currency ||
    !category ||
    !method ||
    !d.frequency ||
    !d.mode
  )
    return null;
  return {
    description: d.description,
    category: category.name,
    paymentMethod: method.name,
    currency: d.currency,
    amountCents: d.amountCents,
    frequency: d.frequency,
    dayOfMonth: d.dayOfMonth ?? null,
    secondDayOfMonth: d.secondDayOfMonth ?? null,
    weekday: d.weekday ?? null,
    monthOfYear: d.monthOfYear ?? null,
    mode: d.mode,
    remindDaysBefore: d.remindDaysBefore ?? 0,
    startDate: today,
    endDate: null,
  };
}

function prompt(
  step: WizardStep,
  d: WizardData,
  catalog: Catalog,
  today: string,
): { text: string; keyboard?: ReturnType<typeof wizardKeyboards.confirm> } {
  switch (step) {
    case "description":
      return { text: msgWizard.askDescription };
    case "amount":
      return { text: msgWizard.askAmount(d.description ?? ""), keyboard: wizardKeyboards.amount() };
    case "currency":
      return { text: msgWizard.askCurrency, keyboard: wizardKeyboards.currency() };
    case "category":
      return {
        text: msgWizard.askCategory,
        keyboard: wizardKeyboards.catalog(catalog.categories, "c"),
      };
    case "method":
      return { text: msgWizard.askMethod, keyboard: wizardKeyboards.catalog(catalog.methods, "m") };
    case "frequency":
      return { text: msgWizard.askFrequency, keyboard: wizardKeyboards.frequency() };
    case "day": {
      const f = d.frequency ?? "monthly";
      return { text: msgWizard.askDay[f], keyboard: wizardKeyboards.day(f) };
    }
    case "mode":
      return { text: msgWizard.askMode, keyboard: wizardKeyboards.mode() };
    case "remind":
      return { text: msgWizard.askRemind, keyboard: wizardKeyboards.remind() };
    case "confirm": {
      const input = toInput(d, catalog, today);
      return input
        ? {
            text: `${recurringDetail(input)}\n\n¿Lo guardo?`,
            keyboard: wizardKeyboards.confirm(),
          }
        : { text: msgWizard.expired };
    }
  }
}

/** Saves the wizard state and shows the next question (as a new message or by editing). */
async function advanceWizard(ctx: BotContext, d: WizardData, edit: boolean): Promise<void> {
  if (d.amountCents === null) d.mode = "confirm"; // variable amount ⇒ always confirm
  const step = nextStep(d);
  await setFlow(ctx, RECURRING_WIZARD_FLOW, step, { ...d });
  const p = prompt(step, d, await userCatalog(ctx), todayCaracas(ctx.app.deps.now()));
  const other = p.keyboard ? { reply_markup: p.keyboard } : {};
  if (edit) await ctx.editMessageText(p.text, other).catch(() => ctx.reply(p.text, other));
  else await ctx.reply(p.text, other);
}

export async function startWizard(ctx: BotContext): Promise<void> {
  if (!ctx.app.session) return;
  await advanceWizard(ctx, {}, false);
}

function wizardData(ctx: BotContext): WizardData | null {
  const conv = ctx.app.conversation;
  return conv?.flow === RECURRING_WIZARD_FLOW ? conv.data : null;
}

/** Sets the day fields from a typed or tapped value; false if it does not fit the frequency. */
function applyDay(d: WizardData, raw: string): boolean {
  const none = { dayOfMonth: null, secondDayOfMonth: null, weekday: null, monthOfYear: null };
  switch (d.frequency) {
    case "monthly": {
      const day = parseDayOfMonth(raw);
      if (day === null) return false;
      Object.assign(d, none, { dayOfMonth: day, dayDone: true });
      return true;
    }
    case "semimonthly": {
      const [a, b, ...more] = raw.split(/\s*(?:,|y)\s*/);
      const d1 = parseDayOfMonth(a ?? "");
      const d2 = parseDayOfMonth(b ?? "");
      if (more.length || d1 === null || d2 === null || d1 === d2) return false;
      const ordered = d1 !== LAST_DAY && (d2 === LAST_DAY || d1 < d2) ? [d1, d2] : [d2, d1];
      Object.assign(d, none, {
        dayOfMonth: ordered[0],
        secondDayOfMonth: ordered[1],
        dayDone: true,
      });
      return true;
    }
    case "weekly": {
      const w = /^[1-7]$/.test(raw) ? Number(raw) : parseWeekday(raw);
      if (w === null) return false;
      Object.assign(d, none, { weekday: w, dayDone: true });
      return true;
    }
    case "yearly": {
      const dm = parseDayMonth(raw);
      if (!dm) return false;
      Object.assign(d, none, { dayOfMonth: dm.day, monthOfYear: dm.month, dayDone: true });
      return true;
    }
    default:
      return false;
  }
}

/** Text typed during the wizard. */
export async function handleWizardStep(
  ctx: BotContext,
  step: string,
  data: Record<string, unknown>,
): Promise<void> {
  const d = data as WizardData;
  const text = (ctx.message?.text ?? "").trim();
  const catalog = await userCatalog(ctx);
  switch (step) {
    case "description":
      if (!text || text.length > MAX_DESCRIPTION) {
        await ctx.reply(msgWizard.invalidDescription);
        return;
      }
      d.description = text;
      break;
    case "amount": {
      const r = parseAmountInput(text);
      if (!r.ok || r.value.rest) {
        await ctx.reply(msgWizard.invalidAmount, { reply_markup: wizardKeyboards.amount() });
        return;
      }
      d.amountCents = r.value.amountCents;
      if (r.value.currency) d.currency = r.value.currency;
      break;
    }
    case "currency": {
      const r = parseAmountInput(`1 ${text}`);
      if (!r.ok || !r.value.currency || r.value.rest) {
        await ctx.reply(msgWizard.askCurrency, { reply_markup: wizardKeyboards.currency() });
        return;
      }
      d.currency = r.value.currency;
      break;
    }
    case "category": {
      const c = findCategory(text.replace(/^#/, ""), catalog);
      if (!c.ok) {
        await ctx.reply(msgWizard.useButtons, {
          reply_markup: wizardKeyboards.catalog(catalog.categories, "c"),
        });
        return;
      }
      d.category = c.value.code;
      break;
    }
    case "method": {
      const m = findPaymentMethod(text.replace(/^@/, ""), d.currency ?? "USD", catalog);
      if (!m.ok) {
        await ctx.reply(msgWizard.useButtons, {
          reply_markup: wizardKeyboards.catalog(catalog.methods, "m"),
        });
        return;
      }
      d.method = m.value.code;
      break;
    }
    case "day":
      if (!applyDay(d, text)) {
        await ctx.reply(msgWizard.invalidDay, {
          reply_markup: wizardKeyboards.day(d.frequency ?? "monthly"),
        });
        return;
      }
      break;
    default: {
      const p = prompt(nextStep(d), d, catalog, todayCaracas(ctx.app.deps.now()));
      await ctx.reply(msgWizard.useButtons, p.keyboard ? { reply_markup: p.keyboard } : {});
      return;
    }
  }
  await advanceWizard(ctx, d, false);
}

/** Wizard buttons: `rw:<step>:<value>`, `rw:new`, `rw:x`, `rw:ok`. */
async function wizardCallback(ctx: BotContext, data: string): Promise<void> {
  if (data === RC.newOne) {
    await ctx.answerCallbackQuery();
    await startWizard(ctx);
    return;
  }
  const d = wizardData(ctx);
  if (data === RC.wizardCancel) {
    if (d) await clearFlow(ctx);
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(msgWizard.cancelled).catch(() => undefined);
    return;
  }
  if (!d) {
    await ctx.answerCallbackQuery({ text: msgWizard.expired });
    await ctx.editMessageReplyMarkup().catch(() => undefined);
    return;
  }
  const session = ctx.app.session;
  if (!session) return;
  const catalog = await userCatalog(ctx);
  if (data === RC.wizardSave) {
    await ctx.answerCallbackQuery();
    const input = toInput(d, catalog, todayCaracas(ctx.app.deps.now()));
    await clearFlow(ctx);
    if (!input) {
      await ctx.editMessageText(msgWizard.expired);
      return;
    }
    const r = await createRecurring(ctx.app.deps, session.userId, input);
    if (!r.ok) {
      await ctx.editMessageText(recurringErrorText(r.error));
      return;
    }
    await ctx.editMessageReplyMarkup().catch(() => undefined);
    await replySaved(ctx, r.value, msgWizard.saved);
    return;
  }
  const [, step, value = ""] = data.split(":");
  switch (step) {
    case "v":
    case "cur":
      if (value !== "USD" && value !== "VES") break;
      if (step === "v") d.amountCents = null;
      d.currency = value;
      break;
    case "c":
      if (byCode(catalog.categories, value)) d.category = value;
      break;
    case "m":
      if (byCode(catalog.methods, value)) d.method = value;
      break;
    case "f":
      if (["monthly", "semimonthly", "weekly", "yearly"].includes(value)) {
        d.frequency = value as Frequency;
        d.dayDone = false;
      }
      break;
    case "d":
      applyDay(d, value);
      break;
    case "o":
      if (value === "confirm" || value === "auto") d.mode = value;
      break;
    case "r":
      if (/^[0-7]$/.test(value)) d.remindDaysBefore = Number(value);
      break;
  }
  await ctx.answerCallbackQuery();
  await advanceWizard(ctx, d, true);
}

// ---------- list and management

/** `/recurrentes` (also ⚙️ Más → 🔁 Recurrentes). */
export async function recurringListCommand(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const list = recurringList(await listRecurring(ctx.app.deps, session.userId));
  await ctx.reply(list.text, { reply_markup: list.keyboard });
}

async function showTemplate(ctx: BotContext, id: number, lead = ""): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const t = await ctx.app.deps.recurring.get(session.userId, id);
  if (!t) {
    await ctx.answerCallbackQuery({ text: recurringErrorText("not_found") });
    return;
  }
  await ctx.answerCallbackQuery();
  const next = nextOccurrence(t, addDays(todayCaracas(ctx.app.deps.now()), -1));
  const text = `${lead}${templateView(t, next)}`;
  const other = { reply_markup: templateKeyboard(t) };
  if (lead) await ctx.editMessageText(text, other).catch(() => ctx.reply(text, other));
  else await ctx.reply(text, other);
}

async function pauseOrResume(ctx: BotContext, id: number, paused: boolean): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const r = await setRecurringPaused(ctx.app.deps, session.userId, id, paused);
  if (!r.ok) {
    await ctx.answerCallbackQuery({ text: recurringErrorText(r.error), show_alert: true });
    return;
  }
  await showTemplate(
    ctx,
    id,
    paused ? "⏸️ Pausado. No te aviso hasta que lo reanudes.\n\n" : "▶️ Reanudado.\n\n",
  );
}

async function startEdit(ctx: BotContext, id: number): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const t = await ctx.app.deps.recurring.get(session.userId, id);
  await ctx.answerCallbackQuery();
  if (!t) {
    await ctx.reply(recurringErrorText("not_found"));
    return;
  }
  await setFlow(ctx, RECURRING_EDIT_FLOW, "line", { id });
  await ctx.reply(msgWizard.editPrompt);
  await ctx.reply(recurringToLine(t, await userCatalog(ctx)));
}

export async function handleEditStep(
  ctx: BotContext,
  _step: string,
  data: Record<string, unknown>,
): Promise<void> {
  const id = typeof data.id === "number" ? data.id : null;
  if (id === null) {
    await clearFlow(ctx);
    await ctx.reply(msgWizard.expired);
    return;
  }
  // Accept the line with or without the command in front.
  const text = (ctx.message?.text ?? "").replace(/^\/recurrente(?:@\w+)?\s*/i, "");
  await saveFromLine(ctx, text, id);
}

async function askDelete(ctx: BotContext, id: number): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const t = await ctx.app.deps.recurring.get(session.userId, id);
  await ctx.answerCallbackQuery();
  if (!t) {
    await ctx.editMessageText(recurringErrorText("not_found")).catch(() => undefined);
    return;
  }
  await ctx.editMessageText(deleteConfirmText(t), { reply_markup: deleteConfirmKeyboard(id) });
}

async function confirmDelete(ctx: BotContext, id: number): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const t = await ctx.app.deps.recurring.get(session.userId, id);
  await ctx.answerCallbackQuery();
  if (!t) {
    await ctx.editMessageText(recurringErrorText("not_found")).catch(() => undefined);
    return;
  }
  await deleteRecurring(ctx.app.deps, session.userId, id);
  await ctx.editMessageText(
    `🗑️ Eliminaste «${t.description}». Los gastos ya registrados se conservan.`,
  );
}

/** 📋 Por pagar: each pending occurrence with its buttons. */
async function showPending(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  await ctx.answerCallbackQuery();
  const today = todayCaracas(ctx.app.deps.now());
  const pending = await ctx.app.deps.recurring.pendingOccurrences(session.userId, today);
  if (pending.length === 0) {
    await ctx.reply(noPendingText);
    return;
  }
  for (const o of pending.slice(0, PENDING_LIST_MAX)) {
    await ctx.reply(occurrenceLine(o, today), { reply_markup: occurrenceKeyboard(o) });
  }
  if (pending.length > PENDING_LIST_MAX) {
    await ctx.reply(
      `…y ${String(pending.length - PENDING_LIST_MAX)} más. Resuelve estos y toca 📋 Por pagar de nuevo.`,
    );
  }
}

// ---------- paying an occurrence

/**
 * Pays and answers: the expense confirmation; the draft buttons when the template's category
 * or method left the catalog; or the error. `edit` = replace the message with the buttons.
 */
async function payAndReply(
  ctx: BotContext,
  occurrenceId: number,
  opts: { amountCents?: number; spentOn?: string },
  edit: boolean,
): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const r = await payOccurrence(ctx.app.deps, session.userId, occurrenceId, opts);
  if (r.ok) {
    const done = paidReply(r.value);
    const other = { reply_markup: done.keyboard };
    if (edit) await ctx.editMessageText(done.text, other).catch(() => ctx.reply(done.text, other));
    else await ctx.reply(done.text, other);
    if (done.alert) await ctx.reply(done.alert);
    return;
  }
  if (r.error.kind === "catalog") {
    const occ = await ctx.app.deps.recurring.getOccurrence(session.userId, occurrenceId);
    if (occ) {
      const catalog = await userCatalog(ctx);
      const t = occ.template;
      const draft: DraftData = {
        amountCents: opts.amountCents ?? t.amountCents ?? 0,
        currency: t.currency,
        rateMilli: null,
        spentOn: opts.spentOn ?? todayCaracas(ctx.app.deps.now()),
        status: "Pagado",
        description: t.description,
        note: null,
        category: byName(catalog.categories, t.category)?.code ?? null,
        method: byName(catalog.methods, t.paymentMethod)?.code ?? null,
        categoryInput: null,
        methodInput: null,
        occurrenceId,
      };
      const p = draftPrompt(draft, catalog);
      if (p) {
        await saveDraft(ctx, draft);
        await ctx.reply(`${payErrorText(r.error)}\n\n${p.text}`, { reply_markup: p.keyboard });
        return;
      }
    }
  }
  const text = payErrorText(r.error);
  if (edit && (r.error.kind === "resolved" || r.error.kind === "not_found")) {
    await ctx.editMessageReplyMarkup().catch(() => undefined);
  }
  await ctx.reply(text);
}

async function payCallback(ctx: BotContext, occurrenceId: number): Promise<void> {
  await ctx.answerCallbackQuery();
  await payAndReply(ctx, occurrenceId, {}, true);
}

/** ✏️ Otro monto / ✏️ Indicar monto and 📅 Otra fecha: ask, then pay with the answer. */
async function askForPayment(
  ctx: BotContext,
  occurrenceId: number,
  step: "amount" | "date",
): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const occ = await ctx.app.deps.recurring.getOccurrence(session.userId, occurrenceId);
  if (!occ || occ.status !== "pending") {
    await ctx.answerCallbackQuery({ text: payErrorText({ kind: occ ? "resolved" : "not_found" }) });
    await ctx.editMessageReplyMarkup().catch(() => undefined);
    return;
  }
  await ctx.answerCallbackQuery();
  await setFlow(ctx, RECURRING_PAY_FLOW, step, { occurrenceId });
  const cur = occ.template.currency === "USD" ? "dólares" : "bolívares";
  await ctx.reply(
    step === "amount"
      ? `✏️ ¿Cuánto pagaste por «${occ.template.description}»? Escribe el monto en ${cur}, por ejemplo: 25,50`
      : `📅 ¿Qué día pagaste «${occ.template.description}»? Ejemplos: hoy, ayer, 15/11`,
  );
}

export async function handlePayStep(
  ctx: BotContext,
  step: string,
  data: Record<string, unknown>,
): Promise<void> {
  const occurrenceId = typeof data.occurrenceId === "number" ? data.occurrenceId : null;
  const text = (ctx.message?.text ?? "").trim();
  if (occurrenceId === null) {
    await clearFlow(ctx);
    await ctx.reply(msgWizard.expired);
    return;
  }
  if (step === "amount") {
    const a = parseAmount(text.replace(/\s*(usd|\$|bs\.?|ves)$/i, ""));
    if (!a.ok) {
      await ctx.reply("❌ No entendí el monto. Ejemplo: 25,50 (o /cancelar)");
      return;
    }
    await clearFlow(ctx);
    await payAndReply(ctx, occurrenceId, { amountCents: a.value }, false);
    return;
  }
  const now = ctx.app.deps.now();
  const d = parseDate(text, now);
  if (!d.ok || d.value > todayCaracas(now)) {
    await ctx.reply("❌ No entendí la fecha. Ejemplos: hoy, ayer, 15/11 (o /cancelar)");
    return;
  }
  await clearFlow(ctx);
  await payAndReply(ctx, occurrenceId, { spentOn: d.value }, false);
}

async function skipCallback(ctx: BotContext, occurrenceId: number): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const r = await skipOccurrence(ctx.app.deps, session.userId, occurrenceId);
  if (!r.ok) {
    await ctx.answerCallbackQuery({ text: payErrorText({ kind: r.error }) });
    await ctx.editMessageReplyMarkup().catch(() => undefined);
    return;
  }
  await ctx.answerCallbackQuery({ text: "Omitido" });
  await ctx.editMessageText(skippedText(r.value)).catch(() => undefined);
}

export function registerRecurringCallbacks(bot: Bot<BotContext>): void {
  const num = (ctx: BotContext) => Number((ctx.match as RegExpMatchArray | undefined)?.[1]);
  bot.callbackQuery(/^rp:(\d+)$/, (ctx) => payCallback(ctx, num(ctx)));
  bot.callbackQuery(/^ra:(\d+)$/, (ctx) => askForPayment(ctx, num(ctx), "amount"));
  bot.callbackQuery(/^rf:(\d+)$/, (ctx) => askForPayment(ctx, num(ctx), "date"));
  bot.callbackQuery(/^rs:(\d+)$/, (ctx) => skipCallback(ctx, num(ctx)));
  bot.callbackQuery(/^rv:(\d+)$/, (ctx) => showTemplate(ctx, num(ctx)));
  bot.callbackQuery(/^rz:(\d+)$/, (ctx) => pauseOrResume(ctx, num(ctx), true));
  bot.callbackQuery(/^rr:(\d+)$/, (ctx) => pauseOrResume(ctx, num(ctx), false));
  bot.callbackQuery(/^re:(\d+)$/, (ctx) => startEdit(ctx, num(ctx)));
  bot.callbackQuery(/^rk:(\d+)$/, (ctx) => askDelete(ctx, num(ctx)));
  bot.callbackQuery(/^ry:(\d+)$/, (ctx) => confirmDelete(ctx, num(ctx)));
  bot.callbackQuery(/^rn$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText("Listo, no eliminé nada.").catch(() => undefined);
  });
  bot.callbackQuery(/^rl$/, (ctx) => showPending(ctx));
  bot.callbackQuery(/^rw:[a-z]+(?::[A-Za-z0-9,]{1,12})?$/, (ctx) =>
    wizardCallback(ctx, ctx.callbackQuery.data),
  );
}
