import { logout } from "../../app/auth/session";
import { clearFlow, type BotContext } from "../context";
import { startChangePassword } from "../flows/change-password";
import { startLogin } from "../flows/login";
import { showProfile } from "../flows/profile";
import { startRecover } from "../flows/recover";
import { startRegister } from "../flows/register";
import { msg } from "../format";
import { anonKeyboard, menuFor } from "../menu";

export async function startCommand(ctx: BotContext) {
  // Deep link from the web: t.me/<bot>?start=registro
  if (!ctx.app.session && typeof ctx.match === "string" && ctx.match.trim() === "registro") {
    await startRegister(ctx);
    return;
  }
  await ctx.reply(ctx.app.session ? msg.welcomeUser : msg.welcomeAnon, {
    reply_markup: menuFor(ctx),
  });
}

export async function helpCommand(ctx: BotContext) {
  await ctx.reply(ctx.app.session ? msg.helpUser : msg.helpAnon);
}

export async function cancelCommand(ctx: BotContext) {
  const had = ctx.app.conversation !== null;
  await clearFlow(ctx);
  await ctx.reply(had ? msg.cancelled : msg.nothingToCancel, { reply_markup: menuFor(ctx) });
}

export async function logoutCommand(ctx: BotContext) {
  if (ctx.from) await logout(ctx.app.deps, ctx.from.id);
  await clearFlow(ctx);
  ctx.app.session = null;
  await ctx.reply(msg.loggedOut, { reply_markup: anonKeyboard() });
}

export const registerCommand = startRegister;
export const loginCommand = startLogin;
export const changePasswordCommand = startChangePassword;
export const recoverCommand = startRecover;
export const profileCommand = showProfile;
