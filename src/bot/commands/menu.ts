import type { Bot, NextFunction } from "grammy";
import { monthlySummary } from "../../app/expenses/monthly-summary";
import { setRateReminder } from "../../app/scheduled/jobs";
import { addMonths, currentMonth } from "../../domain/dates";
import { clearFlow, type BotContext } from "../context";
import { pickCurrency, startNewExpense } from "../flows/new-expense";
import { pickRateDate, startRateInput } from "../flows/rate-input";
import { summaryMessage } from "../format-expenses";
import { msg } from "../format";
import {
  anonKeyboard,
  anonMenuAction,
  menuAction,
  menuFor,
  MN,
  moreKeyboard,
  reminderKeyboard,
  summaryKeyboard,
  type AnonMenuAction,
  type MenuAction,
} from "../menu";
import {
  changePasswordCommand,
  helpCommand,
  loginCommand,
  logoutCommand,
  profileCommand,
  recoverCommand,
  registerCommand,
} from "./account";
import { budgetCommand, pickBudgetCategory, startBudgetInput } from "./budget";
import { categoriesCommand, methodsCommand } from "./catalog";
import { marketCommand, rateCommand } from "./expenses";
import { exportCommand } from "./export";
import { latestCommand } from "./manage";
import { recurringListCommand } from "./recurring";

type Handler = (ctx: BotContext) => Promise<void>;

/** `/menu` — shows the button menu again (e.g. after hiding the keyboard). */
export async function menuCommand(ctx: BotContext): Promise<void> {
  await ctx.reply(
    ctx.app.session ? "👇 Elige una opción del menú." : "👇 Entra o crea tu cuenta.",
    { reply_markup: menuFor(ctx) },
  );
}

async function showSummary(ctx: BotContext, monthsBack: number): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const month = addMonths(currentMonth(ctx.app.deps.now()), -monthsBack);
  const r = await monthlySummary(ctx.app.deps, session.userId, month);
  await ctx.reply(summaryMessage(r), monthsBack === 0 ? { reply_markup: summaryKeyboard() } : {});
}

async function showReminder(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const user = await ctx.app.deps.users.findById(session.userId);
  const on = user?.rateReminder ?? false;
  await ctx.reply(
    `Recordatorio diario de la tasa (9:00): ${on ? "🔔 activado" : "🔕 desactivado"}.`,
    { reply_markup: reminderKeyboard(on) },
  );
}

async function toggleReminder(ctx: BotContext, enabled: boolean): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  await setRateReminder(ctx.app.deps, session.userId, enabled);
  await ctx
    .editMessageText(
      `Recordatorio diario de la tasa (9:00): ${enabled ? "🔔 activado" : "🔕 desactivado"}.`,
      { reply_markup: reminderKeyboard(enabled) },
    )
    .catch(() => undefined);
}

const MENU_ACTIONS: Record<MenuAction, Handler> = {
  expense: startNewExpense,
  rates: rateCommand,
  summary: (ctx) => showSummary(ctx, 0),
  latest: latestCommand,
  export: exportCommand,
  more: (ctx) =>
    ctx.reply("⚙️ Más opciones:", { reply_markup: moreKeyboard() }).then(() => undefined),
};

const ANON_ACTIONS: Record<AnonMenuAction, Handler> = {
  login: loginCommand,
  register: registerCommand,
  recover: recoverCommand,
};

/**
 * A tap on the reply-keyboard menu arrives as its label. It wins over any flow in progress
 * (the flow is cancelled), so the menu is always a way out.
 */
export async function menuText(ctx: BotContext, next: NextFunction): Promise<void> {
  const text = ctx.message?.text;
  const action = menuAction(text);
  const anon = action ? undefined : anonMenuAction(text);
  if (!action && !anon) {
    await next();
    return;
  }
  if (action && !ctx.app.session) {
    // Old keyboard after the session ended (e.g. tapped while in a login step).
    await ctx.reply(msg.loginRequired, { reply_markup: anonKeyboard() });
    return;
  }
  if (ctx.app.conversation) await clearFlow(ctx);
  if (action) await MENU_ACTIONS[action](ctx);
  else if (anon) await ANON_ACTIONS[anon](ctx);
}

/** Inline buttons `mn:*` (⚙️ Más and the follow-up buttons of the menu answers). */
export function registerMenuCallbacks(
  bot: Bot<BotContext>,
  appCommand: Handler,
  webCommand: Handler,
): void {
  const answered =
    (h: Handler): Handler =>
    async (ctx) => {
      await ctx.answerCallbackQuery();
      await h(ctx);
    };
  const actions: Record<string, Handler> = {
    [MN.categories]: answered(categoriesCommand),
    [MN.methods]: answered(methodsCommand),
    [MN.market]: answered(marketCommand),
    [MN.reminder]: answered(showReminder),
    [MN.reminderOn]: answered((ctx) => toggleReminder(ctx, true)),
    [MN.reminderOff]: answered((ctx) => toggleReminder(ctx, false)),
    [MN.profile]: answered(profileCommand),
    [MN.password]: answered(changePasswordCommand),
    [MN.app]: answered(appCommand),
    [MN.web]: answered(webCommand),
    [MN.help]: answered(helpCommand),
    [MN.logout]: answered(logoutCommand),
    [MN.setRate]: answered(startRateInput),
    [MN.rateToday]: (ctx) => pickRateDate(ctx, 0),
    [MN.rateYesterday]: (ctx) => pickRateDate(ctx, 1),
    [MN.rateOther]: (ctx) => pickRateDate(ctx, null),
    [MN.budgets]: answered(budgetCommand),
    [MN.recurring]: answered(recurringListCommand),
    [MN.budgetAdd]: answered(startBudgetInput),
    [MN.previousSummary]: answered((ctx) => showSummary(ctx, 1)),
    [MN.currencyUsd]: (ctx) => pickCurrency(ctx, "USD"),
    [MN.currencyVes]: (ctx) => pickCurrency(ctx, "VES"),
  };
  bot.callbackQuery(/^bg:(u?c\d+)$/, (ctx) => pickBudgetCategory(ctx, ctx.match[1] ?? ""));
  // A regex trigger (not a string) keeps `ctx.match` from looking like command arguments.
  bot.callbackQuery(/^mn:[a-z]+(?::[A-Za-z0-9]{1,3})?$/, async (ctx) => {
    const h = actions[ctx.callbackQuery.data];
    if (h) await h(ctx);
    else await ctx.answerCallbackQuery();
  });
}
