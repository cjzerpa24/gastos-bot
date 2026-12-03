import type { NextFunction } from "grammy";
import { getActiveSession } from "../../app/auth/session";
import type { AppDeps } from "../../app/deps";
import { log } from "../../log";
import { commandName } from "../command-name";
import { deleteIncoming, type BotContext } from "../context";
import { isSecretStep } from "../flows";
import { msg } from "../format";

/** Attaches deps, the active session and the current flow to the context. */
export function loadState(makeDeps: () => AppDeps) {
  return async (ctx: BotContext, next: NextFunction): Promise<void> => {
    const from = ctx.from;
    if (!from || from.is_bot) return;
    if (ctx.chat && ctx.chat.type !== "private") {
      if (ctx.message?.text?.startsWith("/")) await ctx.reply(msg.privateOnly);
      return;
    }
    const deps = makeDeps();
    const [session, conversation] = await Promise.all([
      getActiveSession(deps, from.id),
      deps.conversations.get(from.id, deps.now()),
    ]);
    ctx.app = { deps, session, conversation };

    const command = commandName(ctx.message?.text);
    log.info("update", {
      update_id: ctx.update.update_id,
      kind: ctx.callbackQuery ? "callback" : ctx.message?.contact ? "contact" : "message",
      command,
      user_id: session?.userId ?? null,
      flow: conversation ? `${conversation.flow}:${conversation.step}` : null,
    });

    // A message that arrives after its flow expired: say so (and delete it if it was secret).
    if (!conversation && ctx.message && !command) {
      const stale = await deps.conversations.peek(from.id);
      if (stale) {
        await deps.conversations.delete(from.id);
        if (isSecretStep(stale.flow, stale.step)) await deleteIncoming(ctx);
        await ctx.reply(msg.flowExpired);
        return;
      }
    }
    await next();
  };
}
