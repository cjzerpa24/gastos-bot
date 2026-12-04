import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { hashNewPassword } from "../../src/app/auth/change-password";
import type { AuthDeps } from "../../src/app/auth/deps";
import { login } from "../../src/app/auth/login";
import { IP_HOURLY_MAX } from "../../src/app/auth/rate-limit";
import { recoverByTelegram } from "../../src/app/auth/recover";
import { registerUser } from "../../src/app/auth/register";
import { webLogin } from "../../src/app/auth/web-session";
import type { Identifier } from "../../src/domain/credentials";
import { buildAuthDeps } from "../../src/infra/d1/auth-deps";
import { minutes, nextTgId } from "../helpers";

// AUDIT H1 / PLAN 8.1: web and bot login failures are counted separately.

let clock: Date;
let deps: AuthDeps;
const advance = (ms: number) => (clock = new Date(clock.getTime() + ms));
let ipSeq = 0;
const freshIp = () => `198.18.${String(Math.floor(Math.random() * 250))}.${String(++ipSeq)}`;

beforeEach(() => {
  clock = new Date("2026-12-04T15:00:00Z");
  deps = buildAuthDeps(env, () => clock);
});

async function register() {
  const tg = nextTgId();
  const identifier: Identifier = { kind: "email", value: `lock${String(tg)}@example.com` };
  const r = await registerUser(deps, {
    telegramUserId: tg,
    identifier,
    phoneVerified: false,
    password: await hashNewPassword(deps, "Gastos2026"),
  });
  if (!r.ok) throw new Error(r.error);
  return { identifier, tg };
}

const webFail = (identifier: Identifier, ip: string) =>
  webLogin(deps, { identifier, password: "Wrong12345", ip });
const botFail = (identifier: Identifier, tg: number) =>
  login(deps, { telegramUserId: tg, identifier, password: "Wrong12345" });

describe("login lock isolation (web vs bot)", () => {
  it("5 web failures lock the web but not the owner's bot /login", async () => {
    const { identifier, tg } = await register();
    // Different IPs: the per-identifier web lock is what kicks in.
    for (let i = 0; i < 5; i++) await webFail(identifier, freshIp());
    const web = await webLogin(deps, { identifier, password: "Gastos2026", ip: freshIp() });
    expect(web.ok === false && web.error.kind).toBe("locked");

    const bot = await login(deps, { telegramUserId: tg, identifier, password: "Gastos2026" });
    expect(bot.ok).toBe(true);
  });

  it("5 bot failures still lock the bot", async () => {
    const { identifier, tg } = await register();
    for (let i = 0; i < 5; i++) await botFail(identifier, tg);
    const bot = await login(deps, { telegramUserId: tg, identifier, password: "Gastos2026" });
    expect(bot.ok === false && bot.error.kind).toBe("locked");
  });

  it("/recuperar clears both the bot and the web locks", async () => {
    const { identifier, tg } = await register();
    for (let i = 0; i < 5; i++) await webFail(identifier, freshIp());
    for (let i = 0; i < 5; i++) await botFail(identifier, tg);
    await recoverByTelegram(deps, tg, await hashNewPassword(deps, "Nueva2027"));
    expect((await webLogin(deps, { identifier, password: "Nueva2027", ip: freshIp() })).ok).toBe(
      true,
    );
    expect((await login(deps, { telegramUserId: tg, identifier, password: "Nueva2027" })).ok).toBe(
      true,
    );
  });

  it("an IP gets at most 20 web failures per hour, even if it logs in successfully in between", async () => {
    const own = await register();
    const ip = freshIp();
    let failures = 0;
    // 4 failures + 1 good login resets the 15-minute `ip:` counter, so only the hourly budget stops it.
    while (failures < IP_HOURLY_MAX) {
      const victim = await register();
      for (let i = 0; i < 4 && failures < IP_HOURLY_MAX; i++, failures++) {
        await webFail(victim.identifier, ip);
      }
      if (failures < IP_HOURLY_MAX) {
        expect(
          (await webLogin(deps, { identifier: own.identifier, password: "Gastos2026", ip })).ok,
        ).toBe(true);
      }
      advance(minutes(1));
    }
    const blocked = await webLogin(deps, {
      identifier: own.identifier,
      password: "Gastos2026",
      ip,
    });
    expect(blocked.ok === false && blocked.error.kind).toBe("locked");
    // Another IP is fine; and the budget frees up after an hour.
    expect(
      (await webLogin(deps, { identifier: own.identifier, password: "Gastos2026", ip: freshIp() }))
        .ok,
    ).toBe(true);
    advance(minutes(61));
    expect(
      (await webLogin(deps, { identifier: own.identifier, password: "Gastos2026", ip })).ok,
    ).toBe(true);
  });
});
