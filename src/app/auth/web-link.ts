import { err, ok, type Result } from "../../domain/result";
import type { AuthDeps } from "./deps";
import { checkLock, recordAttempt } from "./rate-limit";
import { createWebSession, hashToken, randomToken, type WebLogin } from "./web-session";

/**
 * "🖥 Abrir el dashboard" in the bot (PLAN 7.13): a one-time link that opens the web dashboard
 * already signed in. The token travels in the URL fragment (`/web/#login=<token>`), so it never
 * reaches server logs or `Referer`; only its SHA-256 is stored.
 *
 * A link is valid for 5 minutes, once, and only while the owner still has an active bot session.
 * Issuing a new link voids the previous ones; so do a password change and "close every session".
 */

export const WEB_LINK_TTL_MS = 5 * 60_000;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
/** Failed redemptions per IP share the 5-tries/15-minutes lock (separate from login). */
const linkIpKey = (ip: string) => `link:ip:${ip}`;

export async function issueWebLoginLink(
  deps: Pick<AuthDeps, "webLoginLinks" | "now">,
  userId: number,
): Promise<{ token: string; expiresAt: Date }> {
  const now = deps.now();
  await deps.webLoginLinks.revokeAllForUser(userId, now);
  const token = randomToken();
  const expiresAt = new Date(now.getTime() + WEB_LINK_TTL_MS);
  await deps.webLoginLinks.create({ tokenHash: await hashToken(token), userId, expiresAt });
  return { token, expiresAt };
}

export type RedeemError = { kind: "invalid_link" } | { kind: "locked"; until: Date };

export async function redeemWebLoginLink(
  deps: Pick<
    AuthDeps,
    "webLoginLinks" | "users" | "sessions" | "webSessions" | "attempts" | "config" | "now"
  >,
  input: { token: string; ip: string },
): Promise<Result<WebLogin, RedeemError>> {
  const now = deps.now();
  const keys = [linkIpKey(input.ip)];
  const lock = await checkLock(deps.attempts, keys, now);
  if (lock) return err({ kind: "locked", until: lock });

  const tokenHash = await hashToken(input.token);
  const found = TOKEN_RE.test(input.token)
    ? await deps.webLoginLinks.findActive(tokenHash, now)
    : null;
  const user = found ? await deps.users.findById(found.userId) : null;
  const botSession = user ? await deps.sessions.findActive(user.telegramUserId, now) : null;
  if (
    !user ||
    botSession?.userId !== user.id ||
    !(await deps.webLoginLinks.consume(tokenHash, now))
  ) {
    await recordAttempt(deps.attempts, keys, false, now);
    return err({ kind: "invalid_link" });
  }
  return ok(await createWebSession(deps, user.id));
}
