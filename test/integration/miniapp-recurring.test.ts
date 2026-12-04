import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createRecurring, type RecurringInput } from "../../src/app/recurring/recurring";
import { buildDeps } from "../../src/infra/d1/deps";
import { makeHarness, registerViaBot } from "../bot-harness";
import { nextTgId } from "../helpers";
import { initDataFor } from "../miniapp-helpers";

// 15 Dec 2026, 11:00 Caracas.
const now = new Date("2026-12-15T15:00:00Z");
const nowSec = Math.floor(now.getTime() / 1000);
const deps = buildDeps(env, () => now);

async function setup() {
  const h = makeHarness({ now: () => now });
  const tg = await registerViaBot(h, nextTgId());
  const user = await deps.users.findByTelegramId(tg);
  const auth = `tma ${await initDataFor(tg, env.BOT_TOKEN, nowSec - 60)}`;
  const call = async (path: string, body?: unknown) => {
    const res = await h.worker.fetch(
      new Request(`https://bot.example.com${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", authorization: auth },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return { call, userId: user?.id ?? 0 };
}

const base: RecurringInput = {
  description: "Internet",
  category: "Servicios (luz, agua, internet)",
  paymentMethod: "Zelle",
  currency: "USD",
  amountCents: 2000,
  frequency: "monthly",
  dayOfMonth: 15,
  secondDayOfMonth: null,
  weekday: null,
  monthOfYear: null,
  mode: "confirm",
  remindDaysBefore: 0,
  startDate: "2026-12-01",
  endDate: null,
};

async function withOccurrence(userId: number, over: Partial<RecurringInput> = {}) {
  const r = await createRecurring(deps, userId, { ...base, ...over });
  if (!r.ok) throw new Error(r.error);
  await deps.recurring.insertOccurrences([
    { recurringId: r.value.recurring.id, userId, dueDate: "2026-12-15" },
  ]);
  const occ = (await deps.recurring.pendingOccurrences(userId, "2026-12-31")).find(
    (o) => o.recurringId === r.value.recurring.id,
  );
  return occ?.id ?? 0;
}

describe("Mini App recurring payments (9.2.9)", () => {
  it("lists what is due and coming up, and pays it", async () => {
    const { call, userId } = await setup();
    const fixed = await withOccurrence(userId);
    const variable = await withOccurrence(userId, { description: "Luz", amountCents: null });
    await createRecurring(deps, userId, { ...base, description: "Netflix", dayOfMonth: 18 });

    const list = await call("/api/recurring");
    expect(list.status).toBe(200);
    expect(list.body.today).toBe("2026-12-15");
    expect((list.body.pending as { id: number }[]).map((o) => o.id).sort()).toEqual(
      [fixed, variable].sort(),
    );
    expect(list.body.upcoming).toMatchObject([{ description: "Netflix", dueDate: "2026-12-18" }]);

    const paid = await call("/api/recurring/pay", { occurrenceId: fixed });
    expect(paid.status).toBe(200);
    expect(paid.body.expense).toMatchObject({ description: "Internet", amountCents: 2000 });
    expect(await call("/api/recurring/pay", { occurrenceId: fixed })).toEqual({
      status: 409,
      body: { error: "Ese pago ya estaba resuelto." },
    });
    expect((await call("/api/recurring/pay", { occurrenceId: variable })).status).toBe(409);
    const v = await call("/api/recurring/pay", { occurrenceId: variable, amount: "31,40" });
    expect(v.body.expense).toMatchObject({ amountCents: 3140 });

    // The summary carries the recurring line and the projection too.
    const s = await call("/api/summary?month=2026-12");
    expect(s.body.recurring).toMatchObject({ count: 3, paid: 2, pending: 1 });
    expect(s.body.projection).toMatchObject({ toPayUsdCents: 2000 });
  });

  it("another user's occurrence is not found", async () => {
    const a = await setup();
    const b = await setup();
    const occ = await withOccurrence(a.userId);
    expect((await b.call("/api/recurring/pay", { occurrenceId: occ })).status).toBe(404);
    expect((await b.call("/api/recurring")).body.pending).toEqual([]);
  });
});
