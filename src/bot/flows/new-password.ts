import { hashNewPassword } from "../../app/auth/change-password";
import type { UserRecord } from "../../app/ports";
import { userIdentifiers, validatePasswordFor } from "../../domain/credentials";
import type { PasswordHash } from "../../infra/crypto/password";
import type { BotContext } from "../context";
import { msg, passwordErrorMessage } from "../format";

/**
 * "Choose a new password" step shared by /clave and /recuperar. Replies with the problem and
 * returns null when the password is not acceptable; otherwise returns its hash (the plaintext
 * is never stored in `conversations`).
 */
export async function readNewPassword(
  ctx: BotContext,
  user: UserRecord | null,
  text: string,
): Promise<PasswordHash | null> {
  const valid = validatePasswordFor(text, user ? userIdentifiers(user) : []);
  if (!valid.ok) {
    await ctx.reply(passwordErrorMessage(valid.error));
    return null;
  }
  const { deps } = ctx.app;
  if (user && (await deps.hasher.verify(text, user.password))) {
    await ctx.reply(msg.samePassword);
    return null;
  }
  return hashNewPassword(deps, text);
}
