import type { SessionRecord, UserRecord } from "../ports";
import type { AuthDeps } from "./deps";

const DAY_MS = 86_400_000;
/** Avoid a write on every update: only slide the expiry when it moved by more than this. */
const EXTEND_GRANULARITY_MS = 60 * 60_000;

export interface ActiveSession {
  sessionId: string;
  userId: number;
  telegramUserId: number;
}

export function sessionExpiry(deps: Pick<AuthDeps, "config">, now: Date): Date {
  return new Date(now.getTime() + deps.config.sessionTtlDays * DAY_MS);
}

export async function createSession(
  deps: Pick<AuthDeps, "sessions" | "config" | "now">,
  user: Pick<UserRecord, "id" | "telegramUserId">,
): Promise<ActiveSession> {
  const now = deps.now();
  const id = crypto.randomUUID();
  await deps.sessions.create({
    id,
    userId: user.id,
    telegramUserId: user.telegramUserId,
    expiresAt: sessionExpiry(deps, now),
  });
  return { sessionId: id, userId: user.id, telegramUserId: user.telegramUserId };
}

/** Active session for this Telegram user, extending it (sliding expiration). */
export async function getActiveSession(
  deps: Pick<AuthDeps, "sessions" | "config" | "now">,
  telegramUserId: number,
): Promise<ActiveSession | null> {
  const now = deps.now();
  const s: SessionRecord | null = await deps.sessions.findActive(telegramUserId, now);
  if (!s) return null;
  const next = sessionExpiry(deps, now);
  const current = new Date(`${s.expiresAt.replace(" ", "T")}Z`);
  if (next.getTime() - current.getTime() > EXTEND_GRANULARITY_MS) {
    await deps.sessions.extend(s.id, next);
  }
  return { sessionId: s.id, userId: s.userId, telegramUserId: s.telegramUserId };
}

/** Revokes every active session of the Telegram user. Returns false if there was none. */
export async function logout(
  deps: Pick<AuthDeps, "sessions" | "now">,
  telegramUserId: number,
): Promise<boolean> {
  return (await deps.sessions.revokeAll(telegramUserId, deps.now())) > 0;
}

/** Closes every bot and web session of the account ("cerrar todas las sesiones"). */
export async function logoutEverywhere(
  deps: Pick<AuthDeps, "sessions" | "webSessions" | "webLoginLinks" | "now">,
  user: Pick<UserRecord, "id" | "telegramUserId">,
): Promise<void> {
  const now = deps.now();
  await deps.sessions.revokeAll(user.telegramUserId, now);
  await deps.webSessions.revokeAllForUser(user.id, now);
  await deps.webLoginLinks.revokeAllForUser(user.id, now);
}

/**
 * "🚫 No fui yo" on a web login notice (PLAN 8.8.1): closes every web session and dashboard
 * link of the account linked to this Telegram user. Bot sessions are kept. False without account.
 */
export async function revokeWebAccess(
  deps: Pick<AuthDeps, "users" | "webSessions" | "webLoginLinks" | "now">,
  telegramUserId: number,
): Promise<boolean> {
  const user = await deps.users.findByTelegramId(telegramUserId);
  if (!user) return false;
  const now = deps.now();
  await deps.webSessions.revokeAllForUser(user.id, now);
  await deps.webLoginLinks.revokeAllForUser(user.id, now);
  return true;
}
