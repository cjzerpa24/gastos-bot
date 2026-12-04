import type { Identifier } from "../../domain/credentials";
import { err, ok, type Result } from "../../domain/result";
import type { AuthDeps } from "./deps";
import type { LoginError } from "./login";
import { DUMMY_PASSWORD } from "./login";
import { checkLock, ipHourKey, ipHourlyLock, recordAttempt, webIdKey } from "./rate-limit";
import { sessionExpiry } from "./session";

/** Web dashboard sessions (PLAN Fase 7): cookie token, SHA-256 stored, independent from the bot. */

export const ipKey = (ip: string) => `ip:${ip}`;

const TOKEN_BYTES = 32;

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** 32 random bytes, base64url (43 chars). */
export function randomToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface WebLogin {
  token: string;
  expiresAt: Date;
  userId: number;
}

export async function webLogin(
  deps: AuthDeps,
  input: { identifier: Identifier; password: string; ip: string },
): Promise<Result<WebLogin, LoginError>> {
  const now = deps.now();
  // Web-only keys: a web failure never locks the bot's /login (it checks `tg:` and `id:`).
  const keys = [ipKey(input.ip), webIdKey(input.identifier)];
  const lock =
    (await checkLock(deps.attempts, keys, now)) ??
    (await ipHourlyLock(deps.attempts, input.ip, now));
  if (lock) return err({ kind: "locked", until: lock });

  const user =
    input.identifier.kind === "email"
      ? await deps.users.findByEmail(input.identifier.value)
      : await deps.users.findByPhone(input.identifier.value);
  const valid = await deps.hasher.verify(
    input.password,
    user?.password ?? { ...DUMMY_PASSWORD, iterations: deps.config.pbkdf2Iterations },
  );
  if (!user || !valid) {
    await recordAttempt(deps.attempts, [...keys, ipHourKey(input.ip)], false, now);
    const lockedNow =
      (await checkLock(deps.attempts, keys, now)) ??
      (await ipHourlyLock(deps.attempts, input.ip, now));
    return err(lockedNow ? { kind: "locked", until: lockedNow } : { kind: "invalid_credentials" });
  }

  await recordAttempt(deps.attempts, keys, true, now);
  return ok(await createWebSession(deps, user.id));
}

/** New web session for an already authenticated user. */
export async function createWebSession(
  deps: Pick<AuthDeps, "webSessions" | "config" | "now">,
  userId: number,
): Promise<WebLogin> {
  const token = randomToken();
  const expiresAt = sessionExpiry(deps, deps.now());
  await deps.webSessions.create({ tokenHash: await hashToken(token), userId, expiresAt });
  return { token, expiresAt, userId };
}

export async function getWebSession(
  deps: Pick<AuthDeps, "webSessions" | "now">,
  token: string,
): Promise<{ userId: number } | null> {
  if (!token) return null;
  return deps.webSessions.findActive(await hashToken(token), deps.now());
}

export async function webLogout(
  deps: Pick<AuthDeps, "webSessions" | "now">,
  token: string,
): Promise<void> {
  if (token) await deps.webSessions.revoke(await hashToken(token), deps.now());
}
