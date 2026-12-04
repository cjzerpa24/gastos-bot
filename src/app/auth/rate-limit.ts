import type { Identifier } from "../../domain/credentials";
import type { AuthAttemptsRepo } from "../ports";

export const MAX_FAILURES = 5;
export const FAILURE_WINDOW_MS = 15 * 60_000;
export const LOCK_MS = 15 * 60_000;

export const tgKey = (telegramUserId: number) => `tg:${telegramUserId}`;
export const idKey = (id: Identifier) => `id:${id.value}`;
/**
 * Web login failures per identifier. Separate from `id:` (bot `/login`) so that someone who
 * knows your email cannot lock you out of the bot by failing on the web (AUDIT H1).
 */
export const webIdKey = (id: Identifier) => `web:${idKey(id)}`;
/** Web login failures per IP over a longer window (only failures are recorded). */
export const ipHourKey = (ip: string) => `ipH:${ip}`;
export const IP_HOURLY_MAX = 20;
export const HOUR_MS = 60 * 60_000;

/**
 * Given ascending failure timestamps, returns when the lock ends: the lock starts at the
 * failure that completes MAX_FAILURES within FAILURE_WINDOW_MS and lasts LOCK_MS.
 */
export function lockedUntil(failures: Date[]): Date | null {
  let until: Date | null = null;
  for (let i = MAX_FAILURES - 1; i < failures.length; i++) {
    const last = failures[i];
    const first = failures[i - (MAX_FAILURES - 1)];
    if (last && first && last.getTime() - first.getTime() <= FAILURE_WINDOW_MS) {
      until = new Date(last.getTime() + LOCK_MS);
    }
  }
  return until;
}

/** Returns the lock end if any key is locked at `now`. */
export async function checkLock(
  attempts: AuthAttemptsRepo,
  keys: string[],
  now: Date,
): Promise<Date | null> {
  const since = new Date(now.getTime() - FAILURE_WINDOW_MS - LOCK_MS);
  let result: Date | null = null;
  for (const key of keys) {
    const until = lockedUntil(await attempts.recentFailures(key, since));
    if (until && until > now && (!result || until > result)) result = until;
  }
  return result;
}

/**
 * Fixed-budget limit: at most `max` failures in any `windowMs`. Returns when the oldest failure
 * in the window leaves it, if the budget is used up at `now`.
 */
export function windowLimitedUntil(
  failures: Date[],
  now: Date,
  max: number,
  windowMs: number,
): Date | null {
  const inWindow = failures.filter((f) => now.getTime() - f.getTime() < windowMs);
  if (inWindow.length < max) return null;
  const oldest = inWindow[inWindow.length - max];
  return oldest ? new Date(oldest.getTime() + windowMs) : null;
}

/** Hourly IP budget of the web login (AUDIT H1, PLAN 8.1.3). */
export async function ipHourlyLock(
  attempts: AuthAttemptsRepo,
  ip: string,
  now: Date,
): Promise<Date | null> {
  const failures = await attempts.recentFailures(ipHourKey(ip), new Date(now.getTime() - HOUR_MS));
  return windowLimitedUntil(failures, now, IP_HOURLY_MAX, HOUR_MS);
}

export async function recordAttempt(
  attempts: AuthAttemptsRepo,
  keys: string[],
  success: boolean,
  now: Date,
): Promise<void> {
  for (const key of keys) await attempts.record(key, success, now);
}
