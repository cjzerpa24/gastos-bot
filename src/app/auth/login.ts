import type { Identifier } from "../../domain/credentials";
import { err, ok, type Result } from "../../domain/result";
import type { AuthDeps } from "./deps";
import { checkLock, idKey, recordAttempt, tgKey } from "./rate-limit";
import { createSession, type ActiveSession } from "./session";

export type LoginError = { kind: "locked"; until: Date } | { kind: "invalid_credentials" };

/** Fixed dummy hash so a missing user costs the same PBKDF2 work as a real one. */
const DUMMY_SALT = "AAAAAAAAAAAAAAAAAAAAAA==";
const DUMMY_HASH = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

export function loginLock(
  deps: Pick<AuthDeps, "attempts" | "now">,
  telegramUserId: number,
  identifier?: Identifier,
): Promise<Date | null> {
  const keys = [tgKey(telegramUserId)];
  if (identifier) keys.push(idKey(identifier));
  return checkLock(deps.attempts, keys, deps.now());
}

export async function login(
  deps: AuthDeps,
  input: { telegramUserId: number; identifier: Identifier; password: string },
): Promise<Result<ActiveSession, LoginError>> {
  const now = deps.now();
  const keys = [tgKey(input.telegramUserId), idKey(input.identifier)];
  const lock = await checkLock(deps.attempts, keys, now);
  if (lock) return err({ kind: "locked", until: lock });

  const user =
    input.identifier.kind === "email"
      ? await deps.users.findByEmail(input.identifier.value)
      : await deps.users.findByPhone(input.identifier.value);

  const valid = await deps.hasher.verify(
    input.password,
    user?.password ?? {
      hash: DUMMY_HASH,
      salt: DUMMY_SALT,
      iterations: deps.config.pbkdf2Iterations,
    },
  );

  // The account is bound to the Telegram account that registered it.
  if (!user || !valid || user.telegramUserId !== input.telegramUserId) {
    await recordAttempt(deps.attempts, keys, false, now);
    const lockedNow = await checkLock(deps.attempts, keys, now);
    return err(lockedNow ? { kind: "locked", until: lockedNow } : { kind: "invalid_credentials" });
  }

  await recordAttempt(deps.attempts, keys, true, now);
  await deps.sessions.revokeAll(input.telegramUserId, now);
  return ok(await createSession(deps, user));
}
