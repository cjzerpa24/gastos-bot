import { Bot, type BotConfig, type Transformer } from "grammy";
import type { AppDeps } from "../app/deps";
import { log } from "../log";
import {
  cancelCommand,
  changePasswordCommand,
  helpCommand,
  loginCommand,
  recoverCommand,
  logoutCommand,
  profileCommand,
  registerCommand,
  startCommand,
} from "./commands/account";
import { expenseCommand, marketCommand, rateCommand, summaryCommand } from "./commands/expenses";
import { deleteCommand, latestCommand, statusCommand } from "./commands/manage";
import { reminderCommand } from "./commands/reminder";
import { exportCommand } from "./commands/export";
import { makeAppCommand } from "./commands/app";
import { BUDGET_FLOW, budgetCommand, handleBudgetStep } from "./commands/budget";
import { menuCommand, menuText, registerMenuCallbacks } from "./commands/menu";
import { handleNewExpenseStep, NEW_EXPENSE_FLOW } from "./flows/new-expense";
import { handleRateInputStep, RATE_INPUT_FLOW } from "./flows/rate-input";
import { registerCallbacks } from "./callbacks";
import { looksLikeExpense } from "../domain/parse-expense";
import { categoriesCommand, methodsCommand } from "./commands/catalog";
import { DRAFT_FLOW, handleDraftStep } from "./flows/expense-draft";
import { registerFlow } from "./flows";
import type { BotContext } from "./context";
import { getFlow } from "./flows";
import { msg } from "./format";
import { loadState } from "./middleware/load-state";
import { requireSession } from "./middleware/require-session";

export interface CreateBotOptions {
  token: string;
  makeDeps: () => AppDeps;
  /** Skips `getMe` (tests). In production `bot.init()` runs lazily once per isolate. */
  botInfo?: BotConfig<BotContext>["botInfo"];
  /** Intercepts Bot API calls (tests never hit the real API). */
  transformer?: Transformer;
  /** Public https origin of this Worker (for the Mini App button). */
  publicUrl?: () => string | undefined;
}

registerFlow(DRAFT_FLOW, {
  public: false,
  secretSteps: [],
  handle: (ctx, step, data) => handleDraftStep(ctx, step, data, expenseCommand),
});

registerFlow(NEW_EXPENSE_FLOW, {
  public: false,
  secretSteps: [],
  handle: (ctx, step, data) => handleNewExpenseStep(ctx, step, data, expenseCommand),
});
registerFlow(RATE_INPUT_FLOW, {
  public: false,
  secretSteps: [],
  handle: (ctx) => handleRateInputStep(ctx),
});

registerFlow(BUDGET_FLOW, { public: false, secretSteps: [], handle: handleBudgetStep });

export function createBot(opts: CreateBotOptions): Bot<BotContext> {
  const bot = new Bot<BotContext>(opts.token, opts.botInfo ? { botInfo: opts.botInfo } : {});
  if (opts.transformer) bot.api.config.use(opts.transformer);

  bot.catch(async (e) => {
    log.error("bot_error", { update_id: e.ctx.update.update_id, error: e.error });
    try {
      await e.ctx.reply(msg.genericError);
    } catch {
      // ignore
    }
  });

  bot.use(loadState(opts.makeDeps));
  bot.use(requireSession);
  // Taps on the reply-keyboard menu (they arrive as text) win over any flow in progress.
  bot.on("message:text", menuText);

  bot.command("start", startCommand);
  bot.command(["ayuda", "help"], helpCommand);
  bot.command("cancelar", cancelCommand);
  bot.command("registro", registerCommand);
  bot.command("login", loginCommand);
  bot.command("recuperar", recoverCommand);
  bot.command("logout", logoutCommand);
  bot.command("clave", changePasswordCommand);
  bot.command("perfil", profileCommand);

  bot.command("g", (ctx) => expenseCommand(ctx));
  bot.command("tasa", rateCommand);
  bot.command("mercado", marketCommand);
  bot.command("resumen", summaryCommand);
  bot.command("ultimos", latestCommand);
  bot.command("borrar", deleteCommand);
  bot.command("estado", statusCommand);
  bot.command("recordatorio", reminderCommand);
  bot.command("exportar", exportCommand);
  bot.command(["presupuesto", "presupuestos"], budgetCommand);
  bot.command("categorias", categoriesCommand);
  bot.command("metodos", methodsCommand);
  const appCommand = makeAppCommand(opts.publicUrl ?? (() => undefined));
  bot.command("app", appCommand);
  bot.command("menu", menuCommand);
  registerCallbacks(bot);
  registerMenuCallbacks(bot, appCommand);

  // Steps of multi-step flows.
  bot.on(["message:text", "message:contact"], async (ctx, next) => {
    const conv = ctx.app.conversation;
    const isCommand = ctx.message.text?.startsWith("/") ?? false;
    const flow = conv ? getFlow(conv.flow) : undefined;
    if (!conv || !flow || isCommand) {
      await next();
      return;
    }
    await flow.handle(ctx, conv.step, conv.data);
  });

  // A plain message that starts with a number is treated as /g (PLAN §5, phase 3).
  bot.on("message:text", async (ctx, next) => {
    if (ctx.app.session && looksLikeExpense(ctx.message.text)) {
      await expenseCommand(ctx, ctx.message.text);
      return;
    }
    await next();
  });

  bot.on("message", async (ctx) => {
    await ctx.reply(`🤔 No entendí. Usa /ayuda para ver los comandos.`);
  });
  bot.on("callback_query", async (ctx) => {
    await ctx.answerCallbackQuery();
  });

  return bot;
}
