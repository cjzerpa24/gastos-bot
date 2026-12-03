import { InlineKeyboard } from "grammy";
import { budgetStatus, removeBudget, setBudget } from "../../app/budgets/budgets";
import {
  budgetLineText,
  MAX_BUDGET_CENTS,
  parseBudgetAmount,
  parseBudgetArgs,
  type BudgetArgsError,
} from "../../domain/budget";
import { byCode } from "../../domain/catalog";
import { currentMonth, monthLabel } from "../../domain/dates";
import { formatUsd } from "../../domain/money";
import { clearFlow, setFlow, userCatalog, type BotContext } from "../context";
import { lookupErrorText } from "../format-expenses";
import { MN } from "../menu";
import { commandArgs } from "./expenses";

/** `/presupuesto` — monthly budgets per category with 80 % / 100 % alerts (PLAN 6.3). */

export const BUDGET_FLOW = "budget_input";
const EXAMPLE = "/presupuesto comida 300";

export const msgBudget = {
  empty:
    "🎯 Aún no tienes presupuestos.\n\n" +
    "Define cuánto quieres gastar al mes por categoría (en dólares) y te aviso al llegar al 80 % y al 100 %.\n" +
    `Toca ➕ Definir presupuesto o escribe: ${EXAMPLE}`,
  footer: `Cambiar: ${EXAMPLE} · Quitar: /presupuesto comida 0`,
  pickCategory: "🎯 ¿Para qué categoría?",
  askAmount: (category: string) =>
    `🎯 ${category}: ¿cuánto quieres gastar como máximo al mes?\n` +
    "Escribe el monto en dólares, por ejemplo: 300 (0 para quitarlo).",
  invalidAmount: "No entendí el monto. Escríbelo en dólares, por ejemplo: 300 (0 para quitarlo).",
  expired: "⌛ Eso ya no está en curso. Toca 🎯 Presupuestos de nuevo.",
  removed: (c: string) => `🗑 Quitaste el presupuesto de ${c}.`,
  notFound: (c: string) => `No tenías presupuesto para “${c}”.`,
} as const;

export function budgetErrorMessage(e: BudgetArgsError): string {
  switch (e.kind) {
    case "missing":
      return `Indica la categoría y el monto en dólares. Ejemplo: ${EXAMPLE}\nPara quitarlo: /presupuesto comida 0`;
    case "usd_only":
      return `Los presupuestos van en dólares (los gastos en Bs. cuentan con su monto en $). Ejemplo: ${EXAMPLE}`;
    case "invalid_amount":
      return `No entendí el monto. Ejemplo: ${EXAMPLE}`;
    case "too_large":
      return `Ese monto es demasiado alto (máximo $1,000,000.00). Ejemplo: ${EXAMPLE}`;
    case "category":
      return `${lookupErrorText("categoría", e.error)} Mira la lista con /categorias. Ejemplo: ${EXAMPLE}`;
  }
}

const budgetsKeyboard = () => new InlineKeyboard().text("➕ Definir presupuesto", MN.budgetAdd);

async function showBudgets(ctx: BotContext, userId: number): Promise<void> {
  const month = currentMonth(ctx.app.deps.now());
  const lines = await budgetStatus(ctx.app.deps, userId, month);
  const text = lines.length
    ? [
        `🎯 Presupuestos de ${monthLabel(month)}`,
        "",
        ...lines.map(budgetLineText),
        "",
        msgBudget.footer,
      ].join("\n")
    : msgBudget.empty;
  await ctx.reply(text, { reply_markup: budgetsKeyboard() });
}

async function saved(ctx: BotContext, userId: number, category: string, cents: number) {
  await setBudget(ctx.app.deps, userId, category, cents);
  const month = currentMonth(ctx.app.deps.now());
  const line = (await budgetStatus(ctx.app.deps, userId, month)).find(
    (l) => l.category === category,
  );
  await ctx.reply(
    `✅ Presupuesto de ${category}: ${formatUsd(cents)} al mes.` +
      (line ? `\n\n${budgetLineText(line)}` : ""),
  );
}

async function removed(ctx: BotContext, userId: number, name: string) {
  const r = await removeBudget(ctx.app.deps, userId, name);
  await ctx.reply(r ? msgBudget.removed(r) : msgBudget.notFound(name));
}

/** `/presupuesto` (list) · `/presupuesto comida 300` (set) · `comida 0` / `borrar comida` (remove). */
export async function budgetCommand(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const args = commandArgs(ctx);
  if (!args) {
    await showBudgets(ctx, session.userId);
    return;
  }
  const r = parseBudgetArgs(args, await userCatalog(ctx));
  if (!r.ok) {
    await ctx.reply(budgetErrorMessage(r.error));
    return;
  }
  if (r.value.action === "set") {
    await saved(ctx, session.userId, r.value.category.name, r.value.amountCents);
    return;
  }
  await removed(ctx, session.userId, r.value.category?.name ?? r.value.name);
}

/** "➕ Definir presupuesto": category buttons (`bg:<code>`). */
export async function startBudgetInput(ctx: BotContext): Promise<void> {
  const { categories } = await userCatalog(ctx);
  const kb = new InlineKeyboard();
  categories.forEach((c, i) => {
    kb.text(c.name, `bg:${c.code}`);
    if (i % 2 === 1) kb.row();
  });
  await ctx.reply(msgBudget.pickCategory, { reply_markup: kb });
}

/** Category tapped: ask the amount (flow `budget_input`, step `amount`). */
export async function pickBudgetCategory(ctx: BotContext, code: string): Promise<void> {
  await ctx.answerCallbackQuery();
  const category = byCode((await userCatalog(ctx)).categories, code);
  if (!category) {
    await ctx.editMessageText(msgBudget.expired).catch(() => undefined);
    return;
  }
  await setFlow(ctx, BUDGET_FLOW, "amount", { category: category.name });
  await ctx.editMessageText(msgBudget.askAmount(category.name)).catch(() => undefined);
}

export async function handleBudgetStep(
  ctx: BotContext,
  _step: string,
  data: Record<string, unknown>,
): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const category = typeof data.category === "string" ? data.category : null;
  if (!category) {
    await clearFlow(ctx);
    await ctx.reply(msgBudget.expired);
    return;
  }
  const r = parseBudgetAmount(ctx.message?.text ?? "");
  if (!r.ok) {
    await ctx.reply(
      r.error === "usd_only" ? budgetErrorMessage({ kind: "usd_only" }) : msgBudget.invalidAmount,
    );
    return;
  }
  if (r.value > MAX_BUDGET_CENTS) {
    await ctx.reply(budgetErrorMessage({ kind: "too_large" }));
    return;
  }
  await clearFlow(ctx);
  if (r.value === 0) await removed(ctx, session.userId, category);
  else await saved(ctx, session.userId, category, r.value);
}
