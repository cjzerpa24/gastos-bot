import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createSession, logoutEverywhere } from "../../src/app/auth/session";
import {
  issueWebLoginLink,
  redeemWebLoginLink,
  WEB_LINK_TTL_MS,
} from "../../src/app/auth/web-link";
import { getWebSession } from "../../src/app/auth/web-session";
import { buildAuthDeps } from "../../src/infra/d1/auth-deps";
import { insertUser, minutes } from "../helpers";

function setup(start = new Date("2046-03-01T12:00:00Z")) {
  let now = start;
  const deps = buildAuthDeps(env, () => now);
  return { deps, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

async function userWithBotSession(deps: ReturnType<typeof setup>["deps"]) {
  const user = await insertUser();
  await createSession(deps, user);
  return user;
}

describe("dashboard links from the bot", () => {
  it("a link opens one web session for its owner, once", async () => {
    const { deps } = setup();
    const user = await userWithBotSession(deps);
    const link = await issueWebLoginLink(deps, user.id);
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(link.expiresAt.getTime() - deps.now().getTime()).toBe(WEB_LINK_TTL_MS);

    const r = await redeemWebLoginLink(deps, { token: link.token, ip: "198.51.100.1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.userId).toBe(user.id);
    expect(await getWebSession(deps, r.value.token)).toEqual({ userId: user.id });

    // Single use.
    expect(await redeemWebLoginLink(deps, { token: link.token, ip: "198.51.100.1" })).toEqual({
      ok: false,
      error: { kind: "invalid_link" },
    });
  });

  it("expires after 5 minutes, and a new link voids the previous one", async () => {
    const { deps, advance } = setup();
    const user = await userWithBotSession(deps);
    const old = await issueWebLoginLink(deps, user.id);
    advance(WEB_LINK_TTL_MS + 1);
    expect((await redeemWebLoginLink(deps, { token: old.token, ip: "x" })).ok).toBe(false);

    const first = await issueWebLoginLink(deps, user.id);
    const second = await issueWebLoginLink(deps, user.id);
    expect((await redeemWebLoginLink(deps, { token: first.token, ip: "x" })).ok).toBe(false);
    expect((await redeemWebLoginLink(deps, { token: second.token, ip: "x" })).ok).toBe(true);
  });

  it("dies when the bot session ends or on 'close every session'", async () => {
    const { deps } = setup();
    const user = await userWithBotSession(deps);
    const link = await issueWebLoginLink(deps, user.id);
    await deps.sessions.revokeAll(user.telegramUserId, deps.now()); // /logout in the bot
    expect(await redeemWebLoginLink(deps, { token: link.token, ip: "x" })).toEqual({
      ok: false,
      error: { kind: "invalid_link" },
    });

    await createSession(deps, user);
    const again = await issueWebLoginLink(deps, user.id);
    await logoutEverywhere(deps, user);
    await createSession(deps, user); // even after logging back in, the old link stays dead
    expect((await redeemWebLoginLink(deps, { token: again.token, ip: "x" })).ok).toBe(false);
  });

  it("rejects malformed and unknown tokens, and locks an IP after 5 bad tries", async () => {
    const { deps, advance } = setup();
    const user = await userWithBotSession(deps);
    const ip = `203.0.113.${String(Math.floor(Math.random() * 200))}`;
    expect(await redeemWebLoginLink(deps, { token: "nope", ip })).toEqual({
      ok: false,
      error: { kind: "invalid_link" },
    });
    for (let i = 0; i < 4; i++) {
      await redeemWebLoginLink(deps, { token: "A".repeat(43), ip });
    }
    const good = await issueWebLoginLink(deps, user.id);
    const locked = await redeemWebLoginLink(deps, { token: good.token, ip });
    expect(locked.ok === false && locked.error.kind).toBe("locked");
    // Another IP is not affected, and the valid link was not consumed by the locked try.
    expect((await redeemWebLoginLink(deps, { token: good.token, ip: "other" })).ok).toBe(true);
    advance(minutes(16));
    const later = await issueWebLoginLink(deps, user.id);
    expect((await redeemWebLoginLink(deps, { token: later.token, ip })).ok).toBe(true);
  });
});
