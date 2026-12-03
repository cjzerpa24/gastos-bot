import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { hashNewPassword } from "../../src/app/auth/change-password";
import type { AuthDeps } from "../../src/app/auth/deps";
import { login, loginLock } from "../../src/app/auth/login";
import {
  completePasswordReset,
  recoverByTelegram,
  requestPasswordReset,
  RESET_TTL_MS,
} from "../../src/app/auth/recover";
import { registerUser } from "../../src/app/auth/register";
import { getActiveSession } from "../../src/app/auth/session";
import { getWebSession, webLogin } from "../../src/app/auth/web-session";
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

async function register(password = "Gastos2026") {
  const tg = nextTgId();
  const identifier: Identifier = { kind: "email", value: `rec${String(tg)}@example.com` };
  const r = await registerUser(deps, {
    telegramUserId: tg,
    identifier,
    phoneVerified: false,
    password: await hashNewPassword(deps, password),
  });
  if (!r.ok) throw new Error(r.error);
  return { user: r.value, identifier, tg };
}

describe("recoverByTelegram", () => {
  it("sets the new password, revokes bot and web sessions and opens a new bot session", async () => {
    const { identifier, tg } = await register();
    const web = await webLogin(deps, { identifier, password: "Gastos2026", ip: "1.1.1.1" });
    if (!web.ok) throw new Error("web login failed");

    const r = await recoverByTelegram(deps, tg, await hashNewPassword(deps, "Nueva2027"));
    if (!r.ok) throw new Error("recover failed");
    expect(await getWebSession(deps, web.value.token)).toBeNull();
    expect((await getActiveSession(deps, tg))?.sessionId).toBe(r.value.sessionId);

    const old = await login(deps, { telegramUserId: tg, identifier, password: "Gastos2026" });
    expect(old.ok).toBe(false);
    const fresh = await login(deps, { telegramUserId: tg, identifier, password: "Nueva2027" });
    expect(fresh.ok).toBe(true);
  });

  it("clears an active lockout", async () => {
    const { identifier, tg } = await register();
    for (let i = 0; i < 5; i++) {
      await login(deps, { telegramUserId: tg, identifier, password: "Mala12345" });
    }
    expect(await loginLock(deps, tg, identifier)).not.toBeNull();
    await recoverByTelegram(deps, tg, await hashNewPassword(deps, "Nueva2027"));
    expect(await loginLock(deps, tg, identifier)).toBeNull();
  });

  it("fails when the Telegram account has no user", async () => {
    const r = await recoverByTelegram(deps, nextTgId(), await hashNewPassword(deps, "Nueva2027"));
    expect(r).toEqual({ ok: false, error: { kind: "no_account" } });
  });
});

describe("web password reset", () => {
  it("issues a token for an existing account and resets the password once", async () => {
    const { user, identifier, tg } = await register();
    const web = await webLogin(deps, { identifier, password: "Gastos2026", ip: "1.1.1.1" });
    if (!web.ok) throw new Error("web login failed");

    const req = await requestPasswordReset(deps, { identifier, ip: "2.2.2.2" });
    if (!req.ok || !req.value) throw new Error("no token");
    expect(req.value.telegramUserId).toBe(tg);
    expect(req.value.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(req.value.expiresAt).toEqual(new Date(clock.getTime() + RESET_TTL_MS));

    const done = await completePasswordReset(deps, {
      token: req.value.token,
      password: "Nueva2027",
    });
    expect(done).toEqual({ ok: true, value: { userId: user.userId, telegramUserId: tg } });
    expect(await getWebSession(deps, web.value.token)).toBeNull();
    expect(await getActiveSession(deps, tg)).toBeNull();
    const again = await completePasswordReset(deps, {
      token: req.value.token,
      password: "Otra20288",
    });
    expect(again).toEqual({ ok: false, error: { kind: "invalid_token" } });
    expect((await webLogin(deps, { identifier, password: "Nueva2027", ip: "1.1.1.1" })).ok).toBe(
      true,
    );
  });

  it("returns no token (but no error) for an unknown identifier", async () => {
    const r = await requestPasswordReset(deps, {
      identifier: { kind: "email", value: "nadie@example.com" },
      ip: "3.3.3.3",
    });
    expect(r).toEqual({ ok: true, value: null });
  });

  it("validates the new password without consuming the token", async () => {
    const { identifier } = await register();
    const req = await requestPasswordReset(deps, { identifier, ip: "4.4.4.4" });
    if (!req.ok || !req.value) throw new Error("no token");
    const weak = await completePasswordReset(deps, { token: req.value.token, password: "corta" });
    expect(weak).toMatchObject({ ok: false, error: { kind: "password" } });
    const withEmail = await completePasswordReset(deps, {
      token: req.value.token,
      password: `${identifier.value.split("@")[0] ?? ""}9`,
    });
    expect(withEmail).toMatchObject({ ok: false, error: { kind: "password" } });
    const good = await completePasswordReset(deps, {
      token: req.value.token,
      password: "Nueva2027",
    });
    expect(good.ok).toBe(true);
  });

  it("expires tokens after 15 minutes and keeps only the newest one", async () => {
    const { identifier } = await register();
    const first = await requestPasswordReset(deps, { identifier, ip: "5.5.5.5" });
    const second = await requestPasswordReset(deps, { identifier, ip: "5.5.5.5" });
    if (!first.ok || !first.value || !second.ok || !second.value) throw new Error("no token");
    expect(
      await completePasswordReset(deps, { token: first.value.token, password: "Nueva2027" }),
    ).toEqual({ ok: false, error: { kind: "invalid_token" } });
    advance(RESET_TTL_MS + 1000);
    expect(
      await completePasswordReset(deps, { token: second.value.token, password: "Nueva2027" }),
    ).toEqual({ ok: false, error: { kind: "invalid_token" } });
  });

  it("rejects garbage tokens", async () => {
    expect(await completePasswordReset(deps, { token: "", password: "Nueva2027" })).toEqual({
      ok: false,
      error: { kind: "invalid_token" },
    });
    expect(
      await completePasswordReset(deps, { token: "x".repeat(43), password: "Nueva2027" }),
    ).toEqual({
      ok: false,
      error: { kind: "invalid_token" },
    });
  });

  it("rate-limits requests per identifier and per IP, even for unknown accounts", async () => {
    const { identifier } = await register();
    for (let i = 0; i < 5; i++) {
      expect((await requestPasswordReset(deps, { identifier, ip: `6.6.6.${String(i)}` })).ok).toBe(
        true,
      );
    }
    expect(await requestPasswordReset(deps, { identifier, ip: "6.6.6.9" })).toMatchObject({
      ok: false,
      error: { kind: "locked" },
    });

    for (let i = 0; i < 5; i++) {
      await requestPasswordReset(deps, {
        identifier: { kind: "email", value: `x${String(i)}@example.com` },
        ip: "7.7.7.7",
      });
    }
    const byIp = await requestPasswordReset(deps, {
      identifier: { kind: "email", value: "otro@example.com" },
      ip: "7.7.7.7",
    });
    expect(byIp).toMatchObject({ ok: false, error: { kind: "locked" } });
    advance(minutes(31));
    expect((await requestPasswordReset(deps, { identifier, ip: "7.7.7.7" })).ok).toBe(true);
  });

  it("a password change through /clave also invalidates pending reset tokens", async () => {
    const { identifier, tg } = await register();
    const req = await requestPasswordReset(deps, { identifier, ip: "8.8.8.8" });
    if (!req.ok || !req.value) throw new Error("no token");
    await recoverByTelegram(deps, tg, await hashNewPassword(deps, "Nueva2027"));
    expect(
      await completePasswordReset(deps, { token: req.value.token, password: "Otra20288" }),
    ).toEqual({ ok: false, error: { kind: "invalid_token" } });
  });
});
