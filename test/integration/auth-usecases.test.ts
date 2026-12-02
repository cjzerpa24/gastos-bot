import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  applyNewPassword,
  hashNewPassword,
  matchesPending,
  verifyCurrentPassword,
} from "../../src/app/auth/change-password";
import type { AuthDeps } from "../../src/app/auth/deps";
import { login, loginLock } from "../../src/app/auth/login";
import { addIdentifier, getProfile } from "../../src/app/auth/profile";
import { lockedUntil } from "../../src/app/auth/rate-limit";
import {
  checkInviteCode,
  hasAccount,
  inviteRequired,
  isIdentifierTaken,
  registerUser,
  registrationLock,
} from "../../src/app/auth/register";
import { getActiveSession, logout } from "../../src/app/auth/session";
import type { Identifier } from "../../src/domain/credentials";
import { buildAuthDeps } from "../../src/infra/d1/auth-deps";
import { minutes, nextTgId } from "../helpers";

let clock: Date;
let deps: AuthDeps;
const advance = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};

beforeEach(() => {
  clock = new Date("2026-12-02T15:00:00Z");
  deps = buildAuthDeps(env, () => clock);
});

async function register(tg: number, id: Identifier, password = "Gastos2026") {
  const hash = await hashNewPassword(deps, password);
  const r = await registerUser(deps, {
    telegramUserId: tg,
    identifier: id,
    phoneVerified: true,
    password: hash,
  });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}
const email = (tg: number): Identifier => ({ kind: "email", value: `user${tg}@example.com` });

describe("lockedUntil", () => {
  const at = (m: number) => new Date(Date.UTC(2026, 0, 1, 0, m));
  it("locks for 15 minutes after the 5th failure within 15 minutes", () => {
    expect(lockedUntil([at(0), at(1), at(2), at(3)])).toBeNull();
    expect(lockedUntil([at(0), at(1), at(2), at(3), at(14)])).toEqual(at(29));
    expect(lockedUntil([at(0), at(1), at(2), at(3), at(16)])).toBeNull();
  });
});

describe("registration", () => {
  it("requires invite mode by config", () => {
    expect(inviteRequired(deps)).toBe(true);
    expect(inviteRequired({ config: { ...deps.config, registrationMode: "open" } })).toBe(false);
  });

  it("checks the invite code and locks after 5 wrong codes", async () => {
    const tg = nextTgId();
    expect(await checkInviteCode(deps, tg, " INVITE123 ")).toEqual({ ok: true, value: true });
    for (let i = 0; i < 4; i++) {
      expect(await checkInviteCode(deps, tg, "nope")).toEqual({
        ok: false,
        error: { kind: "invalid_code" },
      });
    }
    const fifth = await checkInviteCode(deps, tg, "nope");
    expect(fifth.ok === false && fifth.error.kind).toBe("locked");
    expect((await checkInviteCode(deps, tg, "INVITE123")).ok).toBe(false);
    expect(await registrationLock(deps, tg)).not.toBeNull();
    advance(minutes(16));
    expect((await checkInviteCode(deps, tg, "INVITE123")).ok).toBe(true);
  });

  it("rejects any code when no code is configured", async () => {
    const r = await checkInviteCode(
      { ...deps, config: { ...deps.config, registrationCode: undefined } },
      nextTgId(),
      "",
    );
    expect(r.ok).toBe(false);
  });

  it("creates the user and an active session", async () => {
    const tg = nextTgId();
    expect(await hasAccount(deps, tg)).toBe(false);
    const s = await register(tg, email(tg));
    expect(await hasAccount(deps, tg)).toBe(true);
    expect(await isIdentifierTaken(deps, email(tg))).toBe(true);
    expect((await getActiveSession(deps, tg))?.sessionId).toBe(s.sessionId);
  });

  it("marks phone verified only for phones", async () => {
    const tg = nextTgId();
    const phone: Identifier = { kind: "phone", value: `+58414${String(tg).slice(-7)}` };
    expect(await isIdentifierTaken(deps, phone)).toBe(false);
    const s = await register(tg, phone);
    expect((await getProfile(deps, s.userId))?.phoneVerified).toBe(true);
  });

  it("refuses a second account or a taken identifier", async () => {
    const tg = nextTgId();
    await register(tg, email(tg));
    const hash = await hashNewPassword(deps, "Gastos2026");
    expect(
      await registerUser(deps, {
        telegramUserId: tg,
        identifier: email(nextTgId()),
        phoneVerified: false,
        password: hash,
      }),
    ).toEqual({ ok: false, error: "already_registered" });
    expect(
      await registerUser(deps, {
        telegramUserId: nextTgId(),
        identifier: email(tg),
        phoneVerified: false,
        password: hash,
      }),
    ).toEqual({ ok: false, error: "identifier_taken" });
  });
});

describe("login", () => {
  it("logs in with the right password and replaces older sessions", async () => {
    const tg = nextTgId();
    const first = await register(tg, email(tg));
    const r = await login(deps, {
      telegramUserId: tg,
      identifier: email(tg),
      password: "Gastos2026",
    });
    expect(r.ok).toBe(true);
    const active = await getActiveSession(deps, tg);
    expect(active?.sessionId).not.toBe(first.sessionId);
  });

  it("returns a generic error for a wrong password or unknown identifier", async () => {
    const tg = nextTgId();
    await register(tg, email(tg));
    expect(
      await login(deps, { telegramUserId: tg, identifier: email(tg), password: "Wrong1234" }),
    ).toEqual({
      ok: false,
      error: { kind: "invalid_credentials" },
    });
    expect(
      await login(deps, {
        telegramUserId: tg,
        identifier: email(nextTgId()),
        password: "Gastos2026",
      }),
    ).toEqual({ ok: false, error: { kind: "invalid_credentials" } });
  });

  it("refuses an account bound to another Telegram user", async () => {
    const owner = nextTgId();
    await register(owner, email(owner));
    const intruder = nextTgId();
    expect(
      await login(deps, {
        telegramUserId: intruder,
        identifier: email(owner),
        password: "Gastos2026",
      }),
    ).toEqual({ ok: false, error: { kind: "invalid_credentials" } });
    expect(await getActiveSession(deps, intruder)).toBeNull();
  });

  it("locks after 5 failures by Telegram user, then unlocks after 15 minutes", async () => {
    const tg = nextTgId();
    await register(tg, email(tg));
    for (let i = 0; i < 4; i++) {
      await login(deps, { telegramUserId: tg, identifier: email(tg), password: "Wrong1234" });
      advance(minutes(1));
    }
    const fifth = await login(deps, {
      telegramUserId: tg,
      identifier: email(tg),
      password: "Wrong1234",
    });
    expect(fifth.ok === false && fifth.error.kind).toBe("locked");
    const blocked = await login(deps, {
      telegramUserId: tg,
      identifier: email(tg),
      password: "Gastos2026",
    });
    expect(blocked.ok === false && blocked.error.kind).toBe("locked");
    expect(await loginLock(deps, tg)).not.toBeNull();
    advance(minutes(15));
    expect(
      (await login(deps, { telegramUserId: tg, identifier: email(tg), password: "Gastos2026" })).ok,
    ).toBe(true);
  });

  it("locks by identifier across Telegram users", async () => {
    const owner = nextTgId();
    await register(owner, email(owner));
    for (let i = 0; i < 5; i++) {
      await login(deps, {
        telegramUserId: nextTgId(),
        identifier: email(owner),
        password: "Wrong1234",
      });
    }
    const r = await login(deps, {
      telegramUserId: owner,
      identifier: email(owner),
      password: "Gastos2026",
    });
    expect(r.ok === false && r.error.kind).toBe("locked");
    expect(await loginLock(deps, owner, email(owner))).not.toBeNull();
  });

  it("a success resets the failure count", async () => {
    const tg = nextTgId();
    await register(tg, email(tg));
    for (let i = 0; i < 4; i++)
      await login(deps, { telegramUserId: tg, identifier: email(tg), password: "Bad12345" });
    expect(
      (await login(deps, { telegramUserId: tg, identifier: email(tg), password: "Gastos2026" })).ok,
    ).toBe(true);
    const r = await login(deps, {
      telegramUserId: tg,
      identifier: email(tg),
      password: "Bad12345",
    });
    expect(r).toEqual({ ok: false, error: { kind: "invalid_credentials" } });
  });
});

describe("sessions", () => {
  it("slides the expiration with use and expires when idle", async () => {
    const tg = nextTgId();
    await register(tg, email(tg));
    advance(29 * 86_400_000);
    expect(await getActiveSession(deps, tg)).not.toBeNull(); // extended to day 59
    advance(29 * 86_400_000);
    expect(await getActiveSession(deps, tg)).not.toBeNull();
    advance(31 * 86_400_000);
    expect(await getActiveSession(deps, tg)).toBeNull();
  });

  it("logout revokes the session", async () => {
    const tg = nextTgId();
    await register(tg, email(tg));
    expect(await logout(deps, tg)).toBe(true);
    expect(await getActiveSession(deps, tg)).toBeNull();
    expect(await logout(deps, tg)).toBe(false);
  });
});

describe("change password", () => {
  it("verifies the current password, then updates and revokes other sessions", async () => {
    const tg = nextTgId();
    const s = await register(tg, email(tg));
    const input = { userId: s.userId, telegramUserId: tg };
    expect(await verifyCurrentPassword(deps, { ...input, password: "Wrong1234" })).toEqual({
      ok: false,
      error: { kind: "invalid_password" },
    });
    expect((await verifyCurrentPassword(deps, { ...input, password: "Gastos2026" })).ok).toBe(true);

    const pending = await hashNewPassword(deps, "Nueva2027");
    expect(await matchesPending(deps, "Nueva2027", pending)).toBe(true);
    expect(await matchesPending(deps, "Nueva2028", pending)).toBe(false);

    await deps.sessions.create({
      id: crypto.randomUUID(),
      userId: s.userId,
      telegramUserId: tg,
      expiresAt: new Date(clock.getTime() + minutes(60)),
    });
    await applyNewPassword(deps, { ...input, sessionId: s.sessionId, password: pending });
    expect((await getActiveSession(deps, tg))?.sessionId).toBe(s.sessionId);
    expect(
      (await login(deps, { telegramUserId: tg, identifier: email(tg), password: "Nueva2027" })).ok,
    ).toBe(true);
  });

  it("locks after 5 wrong current passwords", async () => {
    const tg = nextTgId();
    const s = await register(tg, email(tg));
    let last;
    for (let i = 0; i < 5; i++) {
      last = await verifyCurrentPassword(deps, {
        userId: s.userId,
        telegramUserId: tg,
        password: "Wrong1234",
      });
    }
    expect(last?.ok === false && last.error.kind).toBe("locked");
    const r = await verifyCurrentPassword(deps, {
      userId: s.userId,
      telegramUserId: tg,
      password: "Gastos2026",
    });
    expect(r.ok === false && r.error.kind).toBe("locked");
  });
});

describe("profile", () => {
  it("adds the missing identifier once and refuses taken ones", async () => {
    const a = nextTgId();
    const sa = await register(a, email(a));
    const phone: Identifier = { kind: "phone", value: `+58416${String(a).slice(-7)}` };
    expect(await addIdentifier(deps, sa.userId, email(a))).toEqual({
      ok: false,
      error: "already_set",
    });
    expect(await addIdentifier(deps, sa.userId, phone)).toEqual({ ok: true, value: true });
    expect(await addIdentifier(deps, sa.userId, phone)).toEqual({
      ok: false,
      error: "already_set",
    });
    // upgrading the same phone to verified via the contact button is allowed
    expect(await addIdentifier(deps, sa.userId, phone, true)).toEqual({ ok: true, value: true });

    const b = nextTgId();
    const sb = await register(b, { kind: "phone", value: `+58424${String(b).slice(-7)}` });
    expect(await addIdentifier(deps, sb.userId, email(a))).toEqual({ ok: false, error: "taken" });
    expect(await addIdentifier(deps, sb.userId, email(b))).toEqual({ ok: true, value: true });
    const c = nextTgId();
    const sc = await register(c, email(c));
    expect(await addIdentifier(deps, sc.userId, phone)).toEqual({ ok: false, error: "taken" });
    expect(await addIdentifier(deps, 999_999_999, phone)).toEqual({
      ok: false,
      error: "not_found",
    });
  });
});
