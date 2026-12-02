import { Bot, type BotConfig, type Transformer } from "grammy";
import type { AppDeps } from "../app/deps";
import { log } from "../log";
import {
  cancelCommand,
  changePasswordCommand,
  helpCommand,
  loginCommand,
  logoutCommand,
  profileCommand,
  registerCommand,
  startCommand,
} from "./commands/account";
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
}

/** Hook for later phases to add commands/handlers after the auth layer. */
export type BotExtension = (bot: Bot<BotContext>) => void;
const extensions: BotExtension[] = [];
export function extendBot(ext: BotExtension): void {
  extensions.push(ext);
}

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

  bot.command("start", startCommand);
  bot.command(["ayuda", "help"], helpCommand);
  bot.command("cancelar", cancelCommand);
  bot.command("registro", registerCommand);
  bot.command("login", loginCommand);
  bot.command("logout", logoutCommand);
  bot.command("clave", changePasswordCommand);
  bot.command("perfil", profileCommand);

  for (const ext of extensions) ext(bot);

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

  for (const ext of fallbackExtensions) ext(bot);

  bot.on("message", async (ctx) => {
    await ctx.reply(`🤔 No entendí. Usa /ayuda para ver los comandos.`);
  });
  bot.on("callback_query", async (ctx) => {
    await ctx.answerCallbackQuery();
  });

  return bot;
}

/** Handlers that run after flows but before the "No entendí" fallback. */
const fallbackExtensions: BotExtension[] = [];
export function extendBotFallback(ext: BotExtension): void {
  fallbackExtensions.push(ext);
}
