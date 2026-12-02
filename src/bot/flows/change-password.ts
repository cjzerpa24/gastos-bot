import {
  applyNewPassword,
  hashNewPassword,
  matchesPending,
  verifyCurrentPassword,
} from "../../app/auth/change-password";
import { validatePassword, type Identifier } from "../../domain/credentials";
import { clearFlow, deleteIncoming, setFlow, type BotContext } from "../context";
import { msg, passwordErrorMessage } from "../format";
import { isPasswordHash } from "./pending-hash";

export const CHANGE_PASSWORD_FLOW = "change_password";
export const CHANGE_PASSWORD_SECRET_STEPS = ["current", "new", "confirm"];

export async function startChangePassword(ctx: BotContext): Promise<void> {
  await setFlow(ctx, CHANGE_PASSWORD_FLOW, "current");
  await ctx.reply(msg.askCurrentPassword);
}

export async function handleChangePasswordStep(
  ctx: BotContext,
  step: string,
  data: Record<string, unknown>,
) {
  await deleteIncoming(ctx);
  const session = ctx.app.session;
  if (!session) return;
  const { deps } = ctx.app;
  const text = ctx.message?.text ?? "";
  const base = { userId: session.userId, telegramUserId: session.telegramUserId };

  if (step === "current") {
    const r = await verifyCurrentPassword(deps, { ...base, password: text });
    if (!r.ok) {
      if (r.error.kind === "locked") {
        await clearFlow(ctx);
        await ctx.reply(msg.locked);
      } else {
        await ctx.reply(msg.invalidCurrentPassword);
      }
      return;
    }
    await setFlow(ctx, CHANGE_PASSWORD_FLOW, "new");
    await ctx.reply(msg.askNewPassword);
    return;
  }

  if (step === "new") {
    const user = await deps.users.findById(session.userId);
    const identifiers: Identifier[] = [];
    if (user?.email) identifiers.push({ kind: "email", value: user.email });
    if (user?.phone) identifiers.push({ kind: "phone", value: user.phone });
    for (const id of identifiers.length ? identifiers : [undefined]) {
      const valid = validatePassword(text, id);
      if (!valid.ok) {
        await ctx.reply(passwordErrorMessage(valid.error));
        return;
      }
    }
    if (user && (await deps.hasher.verify(text, user.password))) {
      await ctx.reply(msg.samePassword);
      return;
    }
    const pending = await hashNewPassword(deps, text);
    await setFlow(ctx, CHANGE_PASSWORD_FLOW, "confirm", { pending });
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
      await setFlow(ctx, CHANGE_PASSWORD_FLOW, "new");
      await ctx.reply(msg.passwordsDontMatch);
      return;
    }
    await applyNewPassword(deps, { ...base, sessionId: session.sessionId, password: pending });
    await clearFlow(ctx);
    await ctx.reply(msg.passwordChanged);
  }
}
