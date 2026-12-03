import { matchesPending } from "../../app/auth/change-password";
import { findAccountByTelegram, recoverByTelegram } from "../../app/auth/recover";
import { maskIdentifier, userIdentifiers } from "../../domain/credentials";
import { clearFlow, deleteIncoming, setFlow, type BotContext } from "../context";
import { msg, recoverStartMessage } from "../format";
import { removeKeyboard } from "../keyboards";
import { mainKeyboard } from "../menu";
import { readNewPassword } from "./new-password";
import { isPasswordHash } from "./pending-hash";

/**
 * `/recuperar`: forgotten password. Public (no session needed). Owning the Telegram account
 * the user registered with is the proof of identity, so no old password is asked.
 */
export const RECOVER_FLOW = "recover";
export const RECOVER_SECRET_STEPS = ["new", "confirm"];

export async function startRecover(ctx: BotContext): Promise<void> {
  const tg = ctx.from?.id;
  if (tg === undefined) return;
  const user = await findAccountByTelegram(ctx.app.deps, tg);
  const [id] = user ? userIdentifiers(user) : [];
  if (!user) {
    await clearFlow(ctx);
    await ctx.reply(msg.recoverNoAccount, { reply_markup: removeKeyboard });
    return;
  }
  await setFlow(ctx, RECOVER_FLOW, "new");
  await ctx.reply(recoverStartMessage(id ? maskIdentifier(id) : ""), {
    reply_markup: removeKeyboard,
  });
}

export async function handleRecoverStep(
  ctx: BotContext,
  step: string,
  data: Record<string, unknown>,
): Promise<void> {
  await deleteIncoming(ctx);
  const tg = ctx.from?.id;
  if (tg === undefined) return;
  const { deps } = ctx.app;
  const text = ctx.message?.text ?? "";

  if (step === "new") {
    const user = await findAccountByTelegram(deps, tg);
    if (!user) {
      await clearFlow(ctx);
      await ctx.reply(msg.recoverNoAccount);
      return;
    }
    const pending = await readNewPassword(ctx, user, text);
    if (!pending) return;
    await setFlow(ctx, RECOVER_FLOW, "confirm", { pending });
    await ctx.reply(msg.askRepeatPassword);
    return;
  }

  if (step === "confirm") {
    const { pending } = data;
    if (!isPasswordHash(pending)) {
      await clearFlow(ctx);
      await ctx.reply(msg.flowExpired);
      return;
    }
    if (!(await matchesPending(deps, text, pending))) {
      await setFlow(ctx, RECOVER_FLOW, "new");
      await ctx.reply(msg.passwordsDontMatch);
      return;
    }
    await clearFlow(ctx);
    const r = await recoverByTelegram(deps, tg, pending);
    if (!r.ok) {
      await ctx.reply(msg.recoverNoAccount);
      return;
    }
    ctx.app.session = r.value;
    await ctx.reply(msg.passwordRecovered, { reply_markup: mainKeyboard() });
  }
}
