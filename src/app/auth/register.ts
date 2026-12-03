import type { Identifier } from "../../domain/credentials";
import { normalizeFullName } from "../../domain/full-name";
import { err, ok, type Result } from "../../domain/result";
import type { PasswordHash } from "../../infra/crypto/password";
import type { AuthDeps } from "./deps";
import { checkLock, recordAttempt, tgKey } from "./rate-limit";
import { createSession, type ActiveSession } from "./session";

export type InviteError = { kind: "locked"; until: Date } | { kind: "invalid_code" };

function constantTimeStringEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

export function inviteRequired(deps: Pick<AuthDeps, "config">): boolean {
  return deps.config.registrationMode === "invite";
}

/** Checks the invite code; a wrong code counts as a failed attempt for the Telegram user. */
export async function checkInviteCode(
  deps: Pick<AuthDeps, "attempts" | "config" | "now">,
  telegramUserId: number,
  code: string,
): Promise<Result<true, InviteError>> {
  const now = deps.now();
  const keys = [tgKey(telegramUserId)];
  const until = await checkLock(deps.attempts, keys, now);
  if (until) return err({ kind: "locked", until });
  const expected = deps.config.registrationCode;
  if (expected && constantTimeStringEqual(code.trim(), expected)) return ok(true);
  await recordAttempt(deps.attempts, keys, false, now);
  const lockedNow = await checkLock(deps.attempts, keys, now);
  return err(lockedNow ? { kind: "locked", until: lockedNow } : { kind: "invalid_code" });
}

/** Lock check for the start of /registro (shares the per-Telegram-user lock with /login). */
export function registrationLock(
  deps: Pick<AuthDeps, "attempts" | "now">,
  telegramUserId: number,
): Promise<Date | null> {
  return checkLock(deps.attempts, [tgKey(telegramUserId)], deps.now());
}

export async function hasAccount(
  deps: Pick<AuthDeps, "users">,
  telegramUserId: number,
): Promise<boolean> {
  return (await deps.users.findByTelegramId(telegramUserId)) !== null;
}

export async function isIdentifierTaken(
  deps: Pick<AuthDeps, "users">,
  id: Identifier,
): Promise<boolean> {
  const found =
    id.kind === "email"
      ? await deps.users.findByEmail(id.value)
      : await deps.users.findByPhone(id.value);
  return found !== null;
}

function normalizedOrNull(raw: string): string | null {
  const r = normalizeFullName(raw);
  return r.ok ? r.value : null;
}

export type RegisterError = "already_registered" | "identifier_taken";

export async function registerUser(
  deps: Pick<AuthDeps, "users" | "sessions" | "config" | "now">,
  input: {
    telegramUserId: number;
    identifier: Identifier;
    phoneVerified: boolean;
    password: PasswordHash;
    /** Optional; re-validated here, an invalid value is dropped (the flow validated it). */
    fullName?: string | null;
  },
): Promise<Result<ActiveSession, RegisterError>> {
  if (await hasAccount(deps, input.telegramUserId)) return err("already_registered");
  const user = await deps.users.create({
    telegramUserId: input.telegramUserId,
    email: input.identifier.kind === "email" ? input.identifier.value : null,
    phone: input.identifier.kind === "phone" ? input.identifier.value : null,
    phoneVerified: input.identifier.kind === "phone" && input.phoneVerified,
    password: input.password,
    fullName: input.fullName ? normalizedOrNull(input.fullName) : null,
  });
  if (!user) {
    return err(
      (await hasAccount(deps, input.telegramUserId)) ? "already_registered" : "identifier_taken",
    );
  }
  return ok(await createSession(deps, user));
}
