import { userIdentifiers, validatePasswordFor, type PasswordError } from "../../domain/credentials";
import { err, ok, type Result } from "../../domain/result";
import type { PasswordHash } from "../../infra/crypto/password";
import type { AuthDeps } from "./deps";
import { checkLock, recordAttempt, tgKey } from "./rate-limit";
import { setNewPassword } from "./recover";
import { createWebSession, type WebLogin } from "./web-session";

export type VerifyCurrentError = { kind: "locked"; until: Date } | { kind: "invalid_password" };

/** Step 1 of /clave: verify the current password (counts towards the lockout). */
export async function verifyCurrentPassword(
  deps: AuthDeps,
  input: { userId: number; telegramUserId: number; password: string },
): Promise<Result<true, VerifyCurrentError>> {
  const now = deps.now();
  const keys = [tgKey(input.telegramUserId)];
  const lock = await checkLock(deps.attempts, keys, now);
  if (lock) return err({ kind: "locked", until: lock });
  const user = await deps.users.findById(input.userId);
  if (user && (await deps.hasher.verify(input.password, user.password))) {
    await recordAttempt(deps.attempts, keys, true, now);
    return ok(true);
  }
  await recordAttempt(deps.attempts, keys, false, now);
  const lockedNow = await checkLock(deps.attempts, keys, now);
  return err(lockedNow ? { kind: "locked", until: lockedNow } : { kind: "invalid_password" });
}

/** Final step of /clave: store the new hash and revoke every other session (bot and web). */
export async function applyNewPassword(
  deps: AuthDeps,
  input: { userId: number; telegramUserId: number; sessionId: string; password: PasswordHash },
): Promise<void> {
  const user = await deps.users.findById(input.userId);
  if (!user) return;
  await setNewPassword(deps, user, input.password, input.sessionId);
}

/** Hash a new password so the confirmation step can compare without keeping the plaintext. */
export function hashNewPassword(deps: Pick<AuthDeps, "hasher" | "config">, password: string) {
  return deps.hasher.hash(password, deps.config.pbkdf2Iterations);
}

export function matchesPending(
  deps: Pick<AuthDeps, "hasher">,
  password: string,
  pending: PasswordHash,
): Promise<boolean> {
  return deps.hasher.verify(password, pending);
}

export type WebChangeError =
  VerifyCurrentError | { kind: "password"; error: PasswordError } | { kind: "same_password" };

/**
 * Web "Cuenta": change the password with the current one. Closes every bot and web session and
 * returns a fresh web session so this browser stays signed in.
 */
export async function changePasswordFromWeb(
  deps: AuthDeps,
  input: { userId: number; current: string; password: string },
): Promise<Result<WebLogin & { telegramUserId: number }, WebChangeError>> {
  const user = await deps.users.findById(input.userId);
  if (!user) return err({ kind: "invalid_password" });
  const valid = validatePasswordFor(input.password, userIdentifiers(user));
  if (!valid.ok) return err({ kind: "password", error: valid.error });
  const current = await verifyCurrentPassword(deps, {
    userId: user.id,
    telegramUserId: user.telegramUserId,
    password: input.current,
  });
  if (!current.ok) return current;
  if (input.current === input.password) return err({ kind: "same_password" });
  await setNewPassword(deps, user, await hashNewPassword(deps, input.password));
  const session = await createWebSession(deps, user.id);
  return ok({ ...session, telegramUserId: user.telegramUserId });
}
