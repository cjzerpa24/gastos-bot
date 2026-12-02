import { err, ok, type Result } from "../../domain/result";
import type { PasswordHash } from "../../infra/crypto/password";
import type { AuthDeps } from "./deps";
import { checkLock, recordAttempt, tgKey } from "./rate-limit";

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

/** Final step of /clave: store the new hash and revoke every other session. */
export async function applyNewPassword(
  deps: AuthDeps,
  input: { userId: number; telegramUserId: number; sessionId: string; password: PasswordHash },
): Promise<void> {
  await deps.users.updatePassword(input.userId, input.password);
  await deps.sessions.revokeAll(input.telegramUserId, deps.now(), input.sessionId);
  await deps.webSessions.revokeAllForUser(input.userId, deps.now());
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
