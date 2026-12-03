import type { NextFunction } from "grammy";
import { commandName, PUBLIC_COMMANDS } from "../command-name";
import { deleteIncoming, type BotContext } from "../context";
import { getFlow, isSecretStep } from "../flows";
import { msg } from "../format";
import { anonKeyboard, anonMenuAction } from "../menu";

/**
 * Lets through, without a session, only the whitelisted commands and the steps of public
 * flows (registration, login). Everything else gets "Inicia sesión con /login".
 */
export async function requireSession(ctx: BotContext, next: NextFunction): Promise<void> {
  if (ctx.app.session) {
    await next();
    return;
  }
  const command = commandName(ctx.message?.text);
  if (command && PUBLIC_COMMANDS.has(command)) {
    await next();
    return;
  }
  // Buttons of the logged-out menu (login, register, recover) = their public commands.
  if (anonMenuAction(ctx.message?.text)) {
    await next();
    return;
  }
  const conv = ctx.app.conversation;
  if (!command && ctx.message && conv && getFlow(conv.flow)?.public) {
    await next();
    return;
  }
  if (conv && ctx.message && isSecretStep(conv.flow, conv.step)) await deleteIncoming(ctx);
  if (ctx.callbackQuery) {
    await ctx.answerCallbackQuery({ text: msg.loginRequired, show_alert: true });
    return;
  }
  await ctx.reply(msg.loginRequired, { reply_markup: anonKeyboard() });
}
