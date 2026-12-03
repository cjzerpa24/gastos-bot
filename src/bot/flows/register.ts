import {
  checkInviteCode,
  hasAccount,
  inviteRequired,
  isIdentifierTaken,
  registerUser,
  registrationLock,
} from "../../app/auth/register";
import { hashNewPassword, matchesPending } from "../../app/auth/change-password";
import { validatePassword } from "../../domain/credentials";
import { normalizeFullName } from "../../domain/full-name";
import { msgFullName } from "../commands/full-name";
import { clearFlow, deleteIncoming, setFlow, type BotContext } from "../context";
import { msg, passwordErrorMessage } from "../format";
import { removeKeyboard, sharePhoneKeyboard, skipFullNameKeyboard } from "../keyboards";
import { mainKeyboard } from "../menu";
import { isIdentifier, readIdentifier } from "./identifier-input";
import { isPasswordHash } from "./pending-hash";

export const REGISTER_FLOW = "register";
/** Steps whose incoming message is a secret and must be deleted. */
export const REGISTER_SECRET_STEPS = ["code", "password", "confirm"];

export async function startRegister(ctx: BotContext): Promise<void> {
  const tg = ctx.from?.id;
  if (tg === undefined) return;
  const { deps } = ctx.app;
  if (ctx.app.session || (await hasAccount(deps, tg))) {
    await clearFlow(ctx);
    await ctx.reply(msg.alreadyRegistered);
    return;
  }
  if (await registrationLock(deps, tg)) {
    await ctx.reply(msg.locked);
    return;
  }
  if (inviteRequired(deps)) {
    await setFlow(ctx, REGISTER_FLOW, "code");
    await ctx.reply(msg.askInviteCode, { reply_markup: removeKeyboard });
    return;
  }
  await askIdentifier(ctx);
}

async function askIdentifier(ctx: BotContext) {
  await setFlow(ctx, REGISTER_FLOW, "identifier");
  await ctx.reply(msg.askIdentifier, { reply_markup: sharePhoneKeyboard() });
}

export async function handleRegisterStep(
  ctx: BotContext,
  step: string,
  data: Record<string, unknown>,
) {
  const tg = ctx.from?.id;
  if (tg === undefined) return;
  const { deps } = ctx.app;

  switch (step) {
    case "code": {
      await deleteIncoming(ctx);
      const r = await checkInviteCode(deps, tg, ctx.message?.text ?? "");
      if (!r.ok) {
        if (r.error.kind === "locked") {
          await clearFlow(ctx);
          await ctx.reply(msg.locked);
        } else {
          await ctx.reply(msg.invalidInviteCode);
        }
        return;
      }
      await askIdentifier(ctx);
      return;
    }

    case "identifier": {
      const input = await readIdentifier(ctx);
      if (!input) return;
      if (await isIdentifierTaken(deps, input.identifier)) {
        await clearFlow(ctx);
        await ctx.reply(msg.identifierTaken, { reply_markup: removeKeyboard });
        return;
      }
      await setFlow(ctx, REGISTER_FLOW, "name", {
        identifier: input.identifier,
        phoneVerified: input.phoneVerified,
      });
      await ctx.reply(msg.askFullName, { reply_markup: skipFullNameKeyboard() });
      return;
    }

    case "name": {
      // Optional: «⏭ Omitir» (or "omitir") skips it; an invalid name asks again.
      const text = (ctx.message?.text ?? "").trim();
      if (!text) {
        await ctx.reply(msg.askFullName, { reply_markup: skipFullNameKeyboard() });
        return;
      }
      let fullName: string | null = null;
      if (text !== msg.skipFullNameButton && text.toLowerCase() !== "omitir") {
        const r = normalizeFullName(text);
        if (!r.ok) {
          await ctx.reply(msgFullName.error(r.error), { reply_markup: skipFullNameKeyboard() });
          return;
        }
        fullName = r.value;
      }
      await setFlow(ctx, REGISTER_FLOW, "password", { ...data, fullName });
      await ctx.reply(msg.askNewPassword, { reply_markup: removeKeyboard });
      return;
    }

    case "password": {
      await deleteIncoming(ctx);
      const identifier = isIdentifier(data.identifier) ? data.identifier : undefined;
      const valid = validatePassword(ctx.message?.text ?? "", identifier);
      if (!valid.ok) {
        await ctx.reply(passwordErrorMessage(valid.error));
        return;
      }
      const pending = await hashNewPassword(deps, valid.value);
      await setFlow(ctx, REGISTER_FLOW, "confirm", { ...data, pending });
      await ctx.reply(msg.askRepeatPassword);
      return;
    }

    case "confirm": {
      await deleteIncoming(ctx);
      const { pending, identifier } = data;
      if (!isPasswordHash(pending) || !isIdentifier(identifier)) {
        await clearFlow(ctx);
        await ctx.reply(msg.flowExpired);
        return;
      }
      if (!(await matchesPending(deps, ctx.message?.text ?? "", pending))) {
        await setFlow(ctx, REGISTER_FLOW, "password", {
          identifier,
          phoneVerified: data.phoneVerified,
          fullName: data.fullName,
        });
        await ctx.reply(msg.passwordsDontMatch);
        return;
      }
      const r = await registerUser(deps, {
        telegramUserId: tg,
        identifier,
        phoneVerified: data.phoneVerified === true,
        password: pending,
        fullName: typeof data.fullName === "string" ? data.fullName : null,
      });
      await clearFlow(ctx);
      if (!r.ok) {
        await ctx.reply(
          r.error === "already_registered" ? msg.alreadyRegistered : msg.identifierTaken,
        );
        return;
      }
      ctx.app.session = r.value;
      await ctx.reply(
        typeof data.fullName === "string"
          ? msg.accountCreatedAs(data.fullName)
          : msg.accountCreated,
        { reply_markup: mainKeyboard() },
      );
      return;
    }
  }
}
