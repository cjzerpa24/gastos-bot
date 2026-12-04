import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { buildDeps } from "../../src/infra/d1/deps";
import { makeHarness, registerViaBot } from "../bot-harness";
import { nextTgId } from "../helpers";

// 15 Dec 2026, 11:00 Caracas.
const now = new Date("2026-12-15T15:00:00Z");
const ORIGIN = "https://bot.example.com";
const deps = buildDeps(env, () => now);

async function loggedIn() {
  const h = makeHarness({ now: () => now });
  const tg = await registerViaBot(h, nextTgId());
  let cookie = "";
  async function call(path: string, body?: unknown, origin: string = ORIGIN) {
    const headers: Record<string, string> = { "cf-connecting-ip": "203.0.113.50", origin };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (cookie) headers.cookie = cookie;
    const res = await h.worker.fetch(
      new Request(`${ORIGIN}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
    );
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0] ?? "";
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }
  const login = await call("/api/web/login", {
    identifier: `user${String(tg)}@example.com`,
    password: "Gastos2026",
  });
  expect(login.status).toBe(200);
  const user = await deps.users.findByTelegramId(tg);
  return { call, userId: user?.id ?? 0 };
}

const internet = {
  description: "Internet",
  category: "c2",
  paymentMethod: "m7",
  currency: "USD",
  amount: "20",
  frequency: "monthly",
  dayOfMonth: 15,
  mode: "confirm",
  remindDaysBefore: 0,
  startDate: "2026-12-01",
  endDate: "",
};

describe("/api/web/recurring", () => {
  it("creates, lists with the overview, edits, pauses and deletes", async () => {
    const { call, userId } = await loggedIn();
    const created = await call("/api/web/recurring", internet);
    expect(created.status).toBe(200);
    const id = (created.body.recurring as { id: number }).id;
    expect(created.body.recurring).toMatchObject({
      description: "Internet",
      category: "Servicios (luz, agua, internet)",
      paymentMethod: "Zelle",
      amountCents: 2000,
      dayOfMonth: 15,
    });
    await call("/api/web/recurring", {
      ...internet,
      description: "Netflix",
      amount: "15,50",
      dayOfMonth: 20,
    });
    await call("/api/web/recurring", {
      ...internet,
      description: "Luz",
      variable: true,
      currency: "VES",
      paymentMethod: "m3",
      frequency: "weekly",
      dayOfMonth: null,
      weekday: 4, // Thursday 17/12
    });
    await deps.recurring.insertOccurrences([{ recurringId: id, userId, dueDate: "2026-12-15" }]);

    const o = await call("/api/web/recurring");
    expect(o.status).toBe(200);
    expect(o.body.today).toBe("2026-12-15");
    expect(
      (o.body.templates as { description: string; next: string }[]).map((t) => [
        t.description,
        t.next,
      ]),
    ).toEqual([
      ["Internet", "2026-12-15"],
      ["Luz", "2026-12-17"],
      ["Netflix", "2026-12-20"],
    ]);
    expect(o.body.pending).toMatchObject([
      { dueDate: "2026-12-15", template: { description: "Internet" } },
    ]);
    expect(o.body.upcoming).toEqual([
      {
        recurringId: expect.any(Number) as number,
        dueDate: "2026-12-17",
        description: "Luz",
        currency: "VES",
        amountCents: null,
      },
      {
        recurringId: expect.any(Number) as number,
        dueDate: "2026-12-20",
        description: "Netflix",
        currency: "USD",
        amountCents: 1550,
      },
    ]);
    expect(o.body.month).toMatchObject({ count: 5, pending: 5, approx: true });
    expect(o.body.projection).toMatchObject({ spentUsdCents: 0 });

    const edited = await call("/api/web/recurring", { ...internet, id, amount: "25" });
    expect(edited.body.recurring).toMatchObject({ id, amountCents: 2500 });
    const paused = await call("/api/web/recurring/pause", { id, paused: true });
    expect(paused.body.recurring).toMatchObject({ paused: true });
    // Pausing drops the future ones; what is already due today can still be paid.
    expect(await deps.recurring.pendingOccurrences(userId, "2026-12-31")).toMatchObject([
      { dueDate: "2026-12-15" },
    ]);

    expect((await call("/api/web/recurring/delete", { id })).status).toBe(200);
    expect((await call("/api/web/recurring/delete", { id })).status).toBe(404);
  });

  it("pays and skips occurrences", async () => {
    const { call, userId } = await loggedIn();
    const a = await call("/api/web/recurring", internet);
    const b = await call("/api/web/recurring", { ...internet, description: "Gym" });
    const ids = [a, b].map((r) => (r.body.recurring as { id: number }).id);
    await deps.recurring.insertOccurrences(
      ids.map((recurringId) => ({ recurringId, userId, dueDate: "2026-12-15" })),
    );
    const pending = await deps.recurring.pendingOccurrences(userId, "2026-12-31");
    const occ = (rid: number) => pending.find((p) => p.recurringId === rid)?.id ?? 0;

    const paid = await call("/api/web/recurring/pay", {
      occurrenceId: occ(ids[0] ?? 0),
      amount: "21,50",
      spentOn: "2026-12-14",
    });
    expect(paid.status).toBe(200);
    expect(paid.body.expense).toMatchObject({
      amountCents: 2150,
      spentOn: "2026-12-14",
      recurringId: ids[0],
    });
    const again = await call("/api/web/recurring/pay", { occurrenceId: occ(ids[0] ?? 0) });
    expect(again).toEqual({
      status: 409,
      body: { error: "Ese pago ya estaba resuelto.", code: "resolved" },
    });
    expect(
      (
        await call("/api/web/recurring/pay", {
          occurrenceId: occ(ids[1] ?? 0),
          spentOn: "2026-12-16",
        })
      ).status,
    ).toBe(400);
    expect((await call("/api/web/recurring/skip", { occurrenceId: occ(ids[1] ?? 0) })).status).toBe(
      200,
    );
    expect(await deps.recurring.pendingOccurrences(userId, "2026-12-31")).toEqual([]);
  });

  it("validates input and keeps users apart", async () => {
    const a = await loggedIn();
    const b = await loggedIn();
    const bad = async (body: Record<string, unknown>) =>
      (await a.call("/api/web/recurring", body)).body.code;
    expect(await bad({ ...internet, amount: "x" })).toBe("invalid");
    expect(await bad({ ...internet, category: "c99" })).toBe("category");
    expect(await bad({ ...internet, dayOfMonth: 40 })).toBe("day");
    expect(await bad({ ...internet, variable: true, mode: "auto" })).toBe("auto_variable");
    expect(await bad({ ...internet, frequency: "daily" })).toBe("invalid");

    const created = await a.call("/api/web/recurring", internet);
    const id = (created.body.recurring as { id: number }).id;
    await deps.recurring.insertOccurrences([
      { recurringId: id, userId: a.userId, dueDate: "2026-12-15" },
    ]);
    const [occ] = await deps.recurring.pendingOccurrences(a.userId, "2026-12-31");
    expect((await b.call("/api/web/recurring")).body.templates).toEqual([]);
    expect((await b.call("/api/web/recurring", { ...internet, id })).status).toBe(404);
    expect((await b.call("/api/web/recurring/pause", { id, paused: true })).status).toBe(404);
    expect((await b.call("/api/web/recurring/delete", { id })).status).toBe(404);
    expect((await b.call("/api/web/recurring/pay", { occurrenceId: occ?.id })).status).toBe(404);
    expect((await b.call("/api/web/recurring/skip", { occurrenceId: occ?.id })).status).toBe(404);
    // CSRF: another origin is refused before anything else.
    expect((await a.call("/api/web/recurring/delete", { id }, "https://evil.example")).status).toBe(
      403,
    );
    expect(await deps.recurring.get(a.userId, id)).not.toBeNull();
  });
});
