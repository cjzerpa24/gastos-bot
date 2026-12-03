import type { Identifier } from "../../domain/credentials";
import type { AuthAttemptsRepo } from "../ports";

export const MAX_FAILURES = 5;
export const FAILURE_WINDOW_MS = 15 * 60_000;
export const LOCK_MS = 15 * 60_000;

export const tgKey = (telegramUserId: number) => `tg:${telegramUserId}`;
export const idKey = (id: Identifier) => `id:${id.value}`;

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

export async function recordAttempt(
  attempts: AuthAttemptsRepo,
  keys: string[],
  success: boolean,
  now: Date,
): Promise<void> {
  for (const key of keys) await attempts.record(key, success, now);
}
