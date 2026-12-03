import { login, loginLock } from "../../app/auth/login";
import { clearFlow, deleteIncoming, setFlow, type BotContext } from "../context";
import { msg } from "../format";
import { removeKeyboard, sharePhoneKeyboard } from "../keyboards";
import { mainKeyboard } from "../menu";
import { isIdentifier, readIdentifier } from "./identifier-input";

export const LOGIN_FLOW = "login";
export const LOGIN_SECRET_STEPS = ["password"];

export async function startLogin(ctx: BotContext): Promise<void> {
  const tg = ctx.from?.id;
  if (tg === undefined) return;
  if (ctx.app.session) {
    await clearFlow(ctx);
    await ctx.reply(msg.alreadyLoggedIn);
    return;
  }
  if (await loginLock(ctx.app.deps, tg)) {
    await ctx.reply(msg.locked);
    return;
  }
  await setFlow(ctx, LOGIN_FLOW, "identifier");
  await ctx.reply(msg.askLoginIdentifier, { reply_markup: sharePhoneKeyboard() });
}

export async function handleLoginStep(
  ctx: BotContext,
  step: string,
  data: Record<string, unknown>,
) {
  const tg = ctx.from?.id;
  if (tg === undefined) return;

  if (step === "identifier") {
    const input = await readIdentifier(ctx);
    if (!input) return;
    await setFlow(ctx, LOGIN_FLOW, "password", { identifier: input.identifier });
    await ctx.reply(msg.askPassword, { reply_markup: removeKeyboard });
    return;
  }

  if (step === "password") {
    await deleteIncoming(ctx);
    await clearFlow(ctx);
    if (!isIdentifier(data.identifier)) {
      await ctx.reply(msg.flowExpired);
      return;
    }
    const r = await login(ctx.app.deps, {
      telegramUserId: tg,
      identifier: data.identifier,
      password: ctx.message?.text ?? "",
    });
    if (!r.ok) {
      await ctx.reply(r.error.kind === "locked" ? msg.locked : msg.invalidCredentials);
      return;
    }
    ctx.app.session = r.value;
    const user = await ctx.app.deps.users.findById(r.value.userId);
    await ctx.reply(user?.fullName ? msg.loggedInAs(user.fullName) : msg.loggedIn, {
      reply_markup: mainKeyboard(),
    });
  }
}
