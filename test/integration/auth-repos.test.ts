import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { D1AuthAttemptsRepo } from "../../src/infra/d1/auth-attempts-repo";
import { D1ConversationsRepo } from "../../src/infra/d1/conversations-repo";
import { D1SessionsRepo } from "../../src/infra/d1/sessions-repo";
import { D1UsersRepo } from "../../src/infra/d1/users-repo";
import { fakeHash, insertUser, minutes, nextTgId } from "../helpers";

const users = new D1UsersRepo(env.DB);
const sessions = new D1SessionsRepo(env.DB);
const attempts = new D1AuthAttemptsRepo(env.DB);
const conversations = new D1ConversationsRepo(env.DB);
const now = new Date("2026-12-02T15:00:00Z");

describe("D1UsersRepo", () => {
  it("creates and finds users by every key", async () => {
    const tg = nextTgId();
    const u = await insertUser({
      telegramUserId: tg,
      email: `a${tg}@x.com`,
      phone: `+58412${tg % 10_000_000}`,
    });
    expect(u.id).toBeGreaterThan(0);
    expect(u.password).toEqual(fakeHash);
    expect((await users.findById(u.id))?.telegramUserId).toBe(tg);
    expect((await users.findByTelegramId(tg))?.id).toBe(u.id);
    expect((await users.findByEmail(`a${tg}@x.com`))?.id).toBe(u.id);
    expect((await users.findByPhone(u.phone!))?.id).toBe(u.id);
    expect(await users.findByEmail("missing@x.com")).toBeNull();
  });

  it("returns null on duplicate telegram id or email", async () => {
    const u = await insertUser();
    const dupTg = await users.create({
      telegramUserId: u.telegramUserId,
      email: "other@x.com",
      phone: null,
      phoneVerified: false,
      password: fakeHash,
    });
    expect(dupTg).toBeNull();
    const dupEmail = await users.create({
      telegramUserId: nextTgId(),
      email: u.email,
      phone: null,
      phoneVerified: false,
      password: fakeHash,
    });
    expect(dupEmail).toBeNull();
  });

  it("enforces email or phone", async () => {
    await expect(
      users.create({
        telegramUserId: nextTgId(),
        email: null,
        phone: null,
        phoneVerified: false,
        password: fakeHash,
      }),
    ).rejects.toThrow();
  });

  it("updates password, email and phone", async () => {
    const a = await insertUser();
    const b = await insertUser();
    await users.updatePassword(a.id, { hash: "bmV3", salt: "c2Fs", iterations: 5 });
    expect((await users.findById(a.id))?.password.iterations).toBe(5);
    expect(await users.setPhone(a.id, "+584140000001", true)).toBe(true);
    expect((await users.findById(a.id))?.phoneVerified).toBe(true);
    expect(await users.setPhone(b.id, "+584140000001", false)).toBe(false);
    expect(await users.setEmail(b.id, a.email!)).toBe(false);
    expect(await users.setEmail(b.id, `new${b.id}@x.com`)).toBe(true);
  });
});

describe("D1SessionsRepo", () => {
  it("finds, extends, revokes and cleans sessions", async () => {
    const u = await insertUser();
    const tg = u.telegramUserId;
    const id = crypto.randomUUID();
    await sessions.create({
      id,
      userId: u.id,
      telegramUserId: tg,
      expiresAt: new Date(now.getTime() + minutes(60)),
    });
    expect((await sessions.findActive(tg, now))?.id).toBe(id);
    expect(await sessions.findActive(tg, new Date(now.getTime() + minutes(61)))).toBeNull();

    await sessions.extend(id, new Date(now.getTime() + minutes(120)));
    expect(await sessions.findActive(tg, new Date(now.getTime() + minutes(61)))).not.toBeNull();
    expect((await sessions.listActive(now)).some((s) => s.telegramUserId === tg)).toBe(true);

    const other = crypto.randomUUID();
    await sessions.create({
      id: other,
      userId: u.id,
      telegramUserId: tg,
      expiresAt: new Date(now.getTime() + minutes(60)),
    });
    expect(await sessions.revokeAll(tg, now, other)).toBe(1);
    expect((await sessions.findActive(tg, now))?.id).toBe(other);
    await sessions.revoke(other, now);
    expect(await sessions.findActive(tg, now)).toBeNull();
    expect(await sessions.deleteExpired(now)).toBeGreaterThanOrEqual(2);
  });
});

describe("D1AuthAttemptsRepo", () => {
  it("returns failures after the last success within the window", async () => {
    const key = `tg:${nextTgId()}`;
    await attempts.record(key, false, new Date(now.getTime() - minutes(20)));
    await attempts.record(key, true, new Date(now.getTime() - minutes(10)));
    await attempts.record(key, false, new Date(now.getTime() - minutes(5)));
    await attempts.record(key, false, new Date(now.getTime() - minutes(1)));
    const failures = await attempts.recentFailures(key, new Date(now.getTime() - minutes(30)));
    expect(failures.map((d) => d.toISOString())).toEqual([
      new Date(now.getTime() - minutes(5)).toISOString(),
      new Date(now.getTime() - minutes(1)).toISOString(),
    ]);
    expect(
      await attempts.deleteOlderThan(new Date(now.getTime() - minutes(15))),
    ).toBeGreaterThanOrEqual(1);
  });
});

describe("D1ConversationsRepo", () => {
  it("upserts, reads, expires and deletes", async () => {
    const tg = nextTgId();
    const expiresAt = new Date(now.getTime() + minutes(10));
    await conversations.set({
      telegramUserId: tg,
      flow: "login",
      step: "identifier",
      data: {},
      expiresAt,
    });
    await conversations.set({
      telegramUserId: tg,
      flow: "login",
      step: "password",
      data: { userId: 1 },
      expiresAt,
    });
    const c = await conversations.get(tg, now);
    expect(c).toMatchObject({ flow: "login", step: "password", data: { userId: 1 } });
    expect(c?.expiresAt.toISOString()).toBe(expiresAt.toISOString());
    expect(await conversations.get(tg, new Date(now.getTime() + minutes(11)))).toBeNull();
    expect(
      await conversations.deleteExpired(new Date(now.getTime() + minutes(11))),
    ).toBeGreaterThanOrEqual(1);
    await conversations.set({ telegramUserId: tg, flow: "x", step: "y", data: {}, expiresAt });
    await conversations.delete(tg);
    expect(await conversations.get(tg, now)).toBeNull();
  });

  it("tolerates corrupt JSON", async () => {
    const tg = nextTgId();
    await env.DB.prepare(
      "INSERT INTO conversations (telegram_user_id, flow, step, data, expires_at) VALUES (?1, 'a', 'b', 'not json', '2999-01-01 00:00:00')",
    )
      .bind(tg)
      .run();
    expect((await conversations.get(tg, now))?.data).toEqual({});
  });
});
