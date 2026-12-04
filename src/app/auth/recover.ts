import {
  userIdentifiers,
  validatePasswordFor,
  type Identifier,
  type PasswordError,
} from "../../domain/credentials";
import { err, ok, type Result } from "../../domain/result";
import type { PasswordHash } from "../../infra/crypto/password";
import type { UserRecord } from "../ports";
import type { AuthDeps } from "./deps";
import { checkLock, idKey, recordAttempt, tgKey, webIdKey } from "./rate-limit";
import { createSession, type ActiveSession } from "./session";
import { hashToken, ipKey, randomToken } from "./web-session";

/**
 * Password recovery. The account is bound to the Telegram account that registered it, so
 * holding that Telegram account is the proof of ownership:
 * - in the bot, `/recuperar` sets a new password directly;
 * - on the web, "¿Olvidaste tu clave?" sends a one-time link to that Telegram chat.
 */

export const RESET_TTL_MS = 15 * 60_000;

/** Rate-limit keys for reset requests (separate from login failures). */
const resetIdKey = (id: Identifier) => `reset:${idKey(id)}`;
const resetIpKey = (ip: string) => `reset:${ipKey(ip)}`;

/**
 * Stores a new password, closes every bot and web session, voids pending reset links and
 * clears login lockouts. `keepSessionId` keeps the bot session that made the change.
 */
export async function setNewPassword(
  deps: AuthDeps,
  user: Pick<UserRecord, "id" | "telegramUserId" | "email" | "phone">,
  password: PasswordHash,
  keepSessionId?: string,
): Promise<void> {
  const now = deps.now();
  await deps.users.updatePassword(user.id, password);
  await deps.sessions.revokeAll(user.telegramUserId, now, keepSessionId);
  await deps.webSessions.revokeAllForUser(user.id, now);
  await deps.passwordResets.revokeAllForUser(user.id, now);
  await deps.webLoginLinks.revokeAllForUser(user.id, now);
  const ids = userIdentifiers(user);
  const keys = [tgKey(user.telegramUserId), ...ids.map(idKey), ...ids.map(webIdKey)];
  await recordAttempt(deps.attempts, keys, true, now);
}

/** Account linked to this Telegram user, if any (for `/recuperar`). */
export function findAccountByTelegram(
  deps: Pick<AuthDeps, "users">,
  telegramUserId: number,
): Promise<UserRecord | null> {
  return deps.users.findByTelegramId(telegramUserId);
}

/** `/recuperar` final step: new password + a fresh bot session. */
export async function recoverByTelegram(
  deps: AuthDeps,
  telegramUserId: number,
  password: PasswordHash,
): Promise<Result<ActiveSession, { kind: "no_account" }>> {
  const user = await deps.users.findByTelegramId(telegramUserId);
  if (!user) return err({ kind: "no_account" });
  await setNewPassword(deps, user, password);
  return ok(await createSession(deps, user));
}

export interface ResetRequest {
  token: string;
  telegramUserId: number;
  expiresAt: Date;
}

/**
 * Web "¿Olvidaste tu clave?". Returns `null` for an unknown identifier: the caller must answer
 * exactly the same either way. Every request counts towards a per-IP and per-identifier limit.
 */
export async function requestPasswordReset(
  deps: AuthDeps,
  input: { identifier: Identifier; ip: string },
): Promise<Result<ResetRequest | null, { kind: "locked"; until: Date }>> {
  const now = deps.now();
  const keys = [resetIpKey(input.ip), resetIdKey(input.identifier)];
  const lock = await checkLock(deps.attempts, keys, now);
  if (lock) return err({ kind: "locked", until: lock });
  await recordAttempt(deps.attempts, keys, false, now);

  const user =
    input.identifier.kind === "email"
      ? await deps.users.findByEmail(input.identifier.value)
      : await deps.users.findByPhone(input.identifier.value);
  if (!user) return ok(null);

  await deps.passwordResets.revokeAllForUser(user.id, now);
  const token = randomToken();
  const expiresAt = new Date(now.getTime() + RESET_TTL_MS);
  await deps.passwordResets.create({
    tokenHash: await hashToken(token),
    userId: user.id,
    expiresAt,
  });
  return ok({ token, telegramUserId: user.telegramUserId, expiresAt });
}

export type ResetError = { kind: "invalid_token" } | { kind: "password"; error: PasswordError };

/** Web reset link: validates the password, consumes the token and sets the new password. */
export async function completePasswordReset(
  deps: AuthDeps,
  input: { token: string; password: string },
): Promise<Result<{ userId: number; telegramUserId: number }, ResetError>> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(input.token)) return err({ kind: "invalid_token" });
  const now = deps.now();
  const tokenHash = await hashToken(input.token);
  const found = await deps.passwordResets.findActive(tokenHash, now);
  const user = found ? await deps.users.findById(found.userId) : null;
  if (!user) return err({ kind: "invalid_token" });

  const valid = validatePasswordFor(input.password, userIdentifiers(user));
  if (!valid.ok) return err({ kind: "password", error: valid.error });

  if (!(await deps.passwordResets.consume(tokenHash, now))) return err({ kind: "invalid_token" });
  const hash = await deps.hasher.hash(input.password, deps.config.pbkdf2Iterations);
  await setNewPassword(deps, user, hash);
  return ok({ userId: user.id, telegramUserId: user.telegramUserId });
}
