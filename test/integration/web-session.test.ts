import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { applyNewPassword, hashNewPassword } from "../../src/app/auth/change-password";
import type { AuthDeps } from "../../src/app/auth/deps";
import { registerUser } from "../../src/app/auth/register";
import { getWebSession, webLogin, webLogout } from "../../src/app/auth/web-session";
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
  const identifier: Identifier = { kind: "email", value: `web${String(tg)}@example.com` };
  const r = await registerUser(deps, {
    telegramUserId: tg,
    identifier,
    phoneVerified: false,
    password: await hashNewPassword(deps, password),
  });
  if (!r.ok) throw new Error(r.error);
  return { user: r.value, identifier, tg };
}

describe("web sessions", () => {
  it("logs in with the account password and resolves the cookie token", async () => {
    const { user, identifier } = await register();
    const r = await webLogin(deps, { identifier, password: "Gastos2026", ip: "1.2.3.4" });
    if (!r.ok) throw new Error("login failed");
    expect(r.value.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await getWebSession(deps, r.value.token)).toEqual({ userId: user.userId });
    expect(await getWebSession(deps, "nope")).toBeNull();

    // Only the hash is stored.
    const row = await env.DB.prepare("SELECT token_hash FROM web_sessions WHERE user_id = ?1")
      .bind(user.userId)
      .first<{ token_hash: string }>();
    expect(row?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.token_hash).not.toBe(r.value.token);
  });

  it("expires after SESSION_TTL_DAYS and on logout", async () => {
    const { identifier } = await register();
    const a = await webLogin(deps, { identifier, password: "Gastos2026", ip: "1.2.3.4" });
    const b = await webLogin(deps, { identifier, password: "Gastos2026", ip: "1.2.3.4" });
    if (!a.ok || !b.ok) throw new Error("login failed");
    await webLogout(deps, a.value.token);
    expect(await getWebSession(deps, a.value.token)).toBeNull();
    expect(await getWebSession(deps, b.value.token)).not.toBeNull();
    advance(deps.config.sessionTtlDays * 86_400_000 + 1000);
    expect(await getWebSession(deps, b.value.token)).toBeNull();
  });

  it("rejects wrong passwords and locks per identifier and per IP", async () => {
    const { identifier } = await register();
    for (let i = 0; i < 4; i++) {
      expect(await webLogin(deps, { identifier, password: "Wrong1234", ip: "9.9.9.9" })).toEqual({
        ok: false,
        error: { kind: "invalid_credentials" },
      });
    }
    const fifth = await webLogin(deps, { identifier, password: "Wrong1234", ip: "9.9.9.9" });
    expect(fifth.ok === false && fifth.error.kind).toBe("locked");
    // Locked by identifier even from another IP, and by IP for another account.
    const other = await register();
    expect((await webLogin(deps, { identifier, password: "Gastos2026", ip: "5.5.5.5" })).ok).toBe(
      false,
    );
    expect(
      (
        await webLogin(deps, {
          identifier: other.identifier,
          password: "Gastos2026",
          ip: "9.9.9.9",
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await webLogin(deps, {
          identifier: other.identifier,
          password: "Gastos2026",
          ip: "5.5.5.5",
        })
      ).ok,
    ).toBe(true);
    advance(minutes(16));
    expect((await webLogin(deps, { identifier, password: "Gastos2026", ip: "9.9.9.9" })).ok).toBe(
      true,
    );
  });

  it("unknown accounts fail like a wrong password", async () => {
    const r = await webLogin(deps, {
      identifier: { kind: "email", value: "nobody@example.com" },
      password: "Gastos2026",
      ip: "1.1.1.1",
    });
    expect(r).toEqual({ ok: false, error: { kind: "invalid_credentials" } });
  });

  it("changing the password revokes every web session", async () => {
    const { user, identifier, tg } = await register();
    const w = await webLogin(deps, { identifier, password: "Gastos2026", ip: "1.2.3.4" });
    if (!w.ok) throw new Error("login failed");
    await applyNewPassword(deps, {
      userId: user.userId,
      telegramUserId: tg,
      sessionId: user.sessionId,
      password: await hashNewPassword(deps, "Nueva2026x"),
    });
    expect(await getWebSession(deps, w.value.token)).toBeNull();
  });

  it("cleans up expired and revoked sessions", async () => {
    const { identifier } = await register();
    const w = await webLogin(deps, { identifier, password: "Gastos2026", ip: "1.2.3.4" });
    if (!w.ok) throw new Error("login failed");
    await webLogout(deps, w.value.token);
    expect(await deps.webSessions.deleteExpired(deps.now())).toBeGreaterThanOrEqual(1);
  });
});
