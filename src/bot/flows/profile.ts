import { addIdentifier, getProfile } from "../../app/auth/profile";
import { maskIdentifier } from "../../domain/credentials";
import { clearFlow, setFlow, type BotContext } from "../context";
import { msg, profileMessage } from "../format";
import { removeKeyboard, sharePhoneKeyboard } from "../keyboards";
import { mainKeyboard } from "../menu";
import { readIdentifier } from "./identifier-input";

export const PROFILE_FLOW = "profile";

export async function showProfile(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const user = await getProfile(ctx.app.deps, session.userId);
  if (!user) return;
  const email = user.email ? maskIdentifier({ kind: "email", value: user.email }) : null;
  const phone = user.phone ? maskIdentifier({ kind: "phone", value: user.phone }) : null;
  const text = profileMessage(email, phone, user.phoneVerified, user.fullName);

  if (!user.phone) {
    await setFlow(ctx, PROFILE_FLOW, "add_phone");
    await ctx.reply(
      `${text}\n\nPara agregar tu teléfono, toca el botón o escríbelo (o /cancelar).`,
      {
        reply_markup: sharePhoneKeyboard(),
      },
    );
  } else if (!user.email) {
    await setFlow(ctx, PROFILE_FLOW, "add_email");
    await ctx.reply(`${text}\n\nPara agregar tu email, escríbelo (o /cancelar).`);
  } else {
    await ctx.reply(user.fullName ? `${text}\n\n✏️ Cambia tu nombre con /nombre.` : text);
  }
}

export async function handleProfileStep(ctx: BotContext, step: string) {
  const session = ctx.app.session;
  if (!session) return;
  const input = await readIdentifier(ctx);
  if (!input) return;
  const expected = step === "add_phone" ? "phone" : "email";
  if (input.identifier.kind !== expected) {
    await ctx.reply(expected === "phone" ? msg.invalidPhone : msg.invalidEmail);
    return;
  }
  const r = await addIdentifier(
    ctx.app.deps,
    session.userId,
    input.identifier,
    input.phoneVerified,
  );
  await clearFlow(ctx);
  if (!r.ok) {
    await ctx.reply(
      r.error === "taken" ? msg.identifierTaken.replace(" Usa /login.", "") : msg.profileComplete,
      {
        reply_markup: removeKeyboard,
      },
    );
    return;
  }
  await ctx.reply(msg.identifierAdded, { reply_markup: mainKeyboard() });
}
