import { env } from "cloudflare:workers";
import type { Api } from "grammy";
import { describe, expect, it } from "vitest";
import { hashNewPassword } from "../../src/app/auth/change-password";
import { registerUser } from "../../src/app/auth/register";
import {
  createRecurring,
  payOccurrence,
  type RecurringInput,
} from "../../src/app/recurring/recurring";
import type { Env } from "../../src/env";
import { buildDeps } from "../../src/infra/d1/deps";
import { countQueries } from "../../src/infra/d1/query-counter";
import { CRON_DAILY, CRON_MARKET, CRON_MONTHLY, runScheduled } from "../../src/scheduled";
import { nextTgId } from "../helpers";

// Each test uses its own years: the cron scans every user's templates.

const base: RecurringInput = {
  description: "Internet",
  category: "Servicios (luz, agua, internet)",
  paymentMethod: "Zelle",
  currency: "USD",
  amountCents: 2000,
  frequency: "monthly",
  dayOfMonth: 5,
  secondDayOfMonth: null,
  weekday: null,
  monthOfYear: null,
  mode: "confirm",
  remindDaysBefore: 0,
  startDate: "2026-01-01",
  endDate: null,
};

function fakeApi() {
  type Sent = { chatId: number; text: string; buttons: string[] };
  // `sent` keeps the recurring messages only; `all` also has rate reminders and summaries.
  const sent: Sent[] = [];
  const all: Sent[] = [];
  const api = {
    sendMessage: (chatId: number, text: string, other?: { reply_markup?: unknown }) => {
      const kb = other?.reply_markup as
        { inline_keyboard?: { callback_data?: string }[][] } | undefined;
      const msg = {
        chatId,
        text,
        buttons: kb?.inline_keyboard?.flat().map((b) => b.callback_data ?? "") ?? [],
      };
      all.push(msg);
      if (text.startsWith("🔁") || text.startsWith("⏰")) sent.push(msg);
      return Promise.resolve({});
    },
  } as unknown as Api;
  return { api, sent, all };
}

const daily = (iso: string) => buildDeps(env, () => new Date(`${iso}T13:00:00Z`));

async function user(registeredAt: string) {
  const deps = buildDeps(env, () => new Date(`${registeredAt}T15:00:00Z`));
  const tg = nextTgId();
  const r = await registerUser(deps, {
    telegramUserId: tg,
    identifier: { kind: "email", value: `rc${String(tg)}@example.com` },
    phoneVerified: false,
    password: await hashNewPassword(deps, "Gastos2026"),
  });
  if (!r.ok) throw new Error(r.error);
  return { userId: r.value.userId, tg, deps };
}

async function template(userId: number, at: string, input: Partial<RecurringInput>) {
  const r = await createRecurring(daily(at), userId, { ...base, ...input });
  if (!r.ok) throw new Error(r.error);
  return r.value.recurring;
}

const occurrences = async (recurringId: number) =>
  (
    await env.DB.prepare(
      "SELECT due_date, status FROM recurring_occurrences WHERE recurring_id = ?1 ORDER BY due_date",
    )
      .bind(recurringId)
      .all<{ due_date: string; status: string }>()
  ).results;

describe("recurring cron job", () => {
  it("notifies a confirm occurrence on its day, once, even if the cron runs twice", async () => {
    const u = await user("2091-03-01");
    const t = await template(u.userId, "2091-03-01", { startDate: "2091-03-01" });
    const { api, sent } = fakeApi();
    await runScheduled(CRON_DAILY, daily("2091-03-04"), api);
    expect(sent.filter((s) => s.chatId === u.tg && s.text.startsWith("🔁"))).toHaveLength(0);
    await runScheduled(CRON_DAILY, daily("2091-03-05"), api);
    await runScheduled(CRON_DAILY, daily("2091-03-05"), api);
    await runScheduled(
      CRON_MARKET,
      buildDeps(env, () => new Date("2091-03-05T21:30:00Z")),
      api,
    );
    const mine = sent.filter((s) => s.chatId === u.tg && s.text.includes("Internet"));
    expect(mine).toHaveLength(1);
    expect(mine[0]?.text).toBe("🔁 Internet · $20.00 · vence hoy");
    expect(mine[0]?.buttons.map((b) => b.slice(0, 3))).toEqual(["rp:", "ra:", "rf:", "rs:"]);
    expect(await occurrences(t.id)).toEqual([{ due_date: "2091-03-05", status: "pending" }]);
  });

  it("catches up missed dates (up to 31 days back) and follows up 3 days later, once", async () => {
    const u = await user("2092-01-01");
    const t = await template(u.userId, "2092-01-01", {
      frequency: "weekly",
      dayOfMonth: null,
      weekday: 1,
      startDate: "2091-12-01",
    });
    const { api, sent } = fakeApi();
    await runScheduled(CRON_DAILY, daily("2092-01-14"), api);
    // Mondays from 2091-12-14 (31 days back) to 2092-01-14.
    expect((await occurrences(t.id)).map((o) => o.due_date)).toEqual([
      "2091-12-17",
      "2091-12-24",
      "2091-12-31",
      "2092-01-07",
      "2092-01-14",
    ]);
    const notices = sent.filter((s) => s.chatId === u.tg);
    expect(notices.length).toBe(5);
    await runScheduled(CRON_DAILY, daily("2092-01-15"), api);
    const followups = sent.filter(
      (s) => s.chatId === u.tg && s.text.startsWith("⏰ Sigue pendiente"),
    );
    // Those due on or before 2092-01-12 (15 − 3 days): four of them, once each.
    expect(followups).toHaveLength(4);
    await runScheduled(CRON_DAILY, daily("2092-01-16"), api);
    expect(sent.filter((s) => s.chatId === u.tg && s.text.startsWith("⏰"))).toHaveLength(4);
  });

  it("remind_days_before sends the notice early", async () => {
    const u = await user("2093-05-01");
    await template(u.userId, "2093-05-01", { remindDaysBefore: 2, startDate: "2093-05-01" });
    const { api, sent } = fakeApi();
    await runScheduled(CRON_DAILY, daily("2093-05-03"), api);
    expect(sent.find((s) => s.chatId === u.tg)?.text).toBe("🔁 Internet · $20.00 · vence el 05/05");
  });

  it("auto mode registers the expense on its date and tells the user; never twice", async () => {
    const u = await user("2094-07-01");
    const t = await template(u.userId, "2094-07-01", { mode: "auto", startDate: "2094-07-01" });
    const { api, sent } = fakeApi();
    await runScheduled(CRON_DAILY, daily("2094-07-05"), api);
    await runScheduled(CRON_DAILY, daily("2094-07-05"), api);
    await runScheduled(CRON_DAILY, daily("2094-07-06"), api);
    const mine = sent.filter((s) => s.chatId === u.tg);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.text).toContain("🔁 Registré solo: Internet");
    const { results } = await env.DB.prepare(
      "SELECT spent_on, recurring_id, amount_cents FROM expenses WHERE user_id = ?1",
    )
      .bind(u.userId)
      .all();
    expect(results).toEqual([{ spent_on: "2094-07-05", recurring_id: t.id, amount_cents: 2000 }]);
  });

  it("an auto payment that fails becomes a notice with buttons and is not retried", async () => {
    const u = await user("2095-02-01");
    const t = await template(u.userId, "2095-02-01", {
      mode: "auto",
      currency: "VES",
      paymentMethod: "Pago Móvil",
      amountCents: 500_000,
      startDate: "2095-02-01",
    });
    const { api, sent } = fakeApi();
    await runScheduled(CRON_DAILY, daily("2095-02-05"), api);
    await runScheduled(CRON_DAILY, daily("2095-02-06"), api);
    const mine = sent.filter((s) => s.chatId === u.tg);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.text).toContain("No pude registrar solo «Internet»");
    expect(mine[0]?.buttons[0]).toMatch(/^rp:/);
    expect(await occurrences(t.id)).toEqual([{ due_date: "2095-02-05", status: "pending" }]);
  });

  it("paused templates generate nothing; users without a bot session get no notice", async () => {
    const a = await user("2096-04-01");
    const t = await template(a.userId, "2096-04-01", { startDate: "2096-04-01" });
    await a.deps.recurring.setPaused(a.userId, t.id, true);
    const b = await user("2096-04-01");
    await template(b.userId, "2096-04-01", { startDate: "2096-04-01" });
    await b.deps.sessions.revokeAll(b.tg, new Date("2096-04-02T00:00:00Z"));
    const { api, sent } = fakeApi();
    await runScheduled(CRON_DAILY, daily("2096-04-05"), api);
    expect(await occurrences(t.id)).toEqual([]);
    expect(sent.filter((s) => s.chatId === a.tg || s.chatId === b.tg)).toEqual([]);
  });

  it("stays within the query and send budget with many due occurrences, and finishes later", async () => {
    const { api, sent, all } = fakeApi();
    // Like worker.scheduled: a fresh counter per invocation, shared with the jobs.
    async function run(cron: string, iso: string) {
      const counted = countQueries(env.DB);
      const d = buildDeps({ ...env, DB: counted.db } as Env, () => new Date(iso));
      const before = all.length;
      await runScheduled(cron, d, api, { queriesUsed: counted.count });
      expect(counted.count()).toBeLessThanOrEqual(45);
      expect(all.length - before).toBeLessThanOrEqual(44);
    }
    const users = [];
    for (let i = 0; i < 25; i++) {
      const u = await user("2097-09-01");
      await template(u.userId, "2097-09-01", { startDate: "2097-09-01" });
      await template(u.userId, "2097-09-01", {
        description: "Netflix",
        mode: "auto",
        startDate: "2097-09-01",
      });
      users.push(u);
    }
    const tgs = new Set(users.map((u) => u.tg));
    await run(CRON_DAILY, "2097-09-05T13:00:00Z");
    // The evening run and the next days continue without repeating anything.
    await run(CRON_MARKET, "2097-09-05T21:30:00Z");
    await run(CRON_DAILY, "2097-09-06T13:00:00Z");
    await run(CRON_DAILY, "2097-09-07T13:00:00Z");
    const internet = sent.filter((s) => tgs.has(s.chatId) && s.text.includes("Internet"));
    expect(new Set(internet.map((s) => s.chatId)).size).toBe(25);
    expect(internet).toHaveLength(25);
  });

  it("the day-1 monthly report has the closed month's recurring expenses (9.2.7)", async () => {
    const u = await user("2098-03-20");
    const a = await template(u.userId, "2098-03-20", { startDate: "2098-03-01", dayOfMonth: 5 });
    const b = await template(u.userId, "2098-03-20", {
      description: "Netflix",
      amountCents: 1500,
      startDate: "2098-03-01",
      dayOfMonth: 25,
    });
    const d = daily("2098-03-26");
    await d.recurring.insertOccurrences([
      { recurringId: a.id, userId: u.userId, dueDate: "2098-03-05" },
      { recurringId: b.id, userId: u.userId, dueDate: "2098-03-25" },
    ]);
    const [first] = await d.recurring.pendingOccurrences(u.userId, "2098-03-05");
    expect((await payOccurrence(d, u.userId, first?.id ?? 0)).ok).toBe(true);
    const { api, all } = fakeApi();
    await runScheduled(
      CRON_MONTHLY,
      buildDeps(env, () => new Date("2098-04-01T12:00:00Z")),
      api,
    );
    const report = all.find((m) => m.chatId === u.tg && m.text.startsWith("📊"))?.text ?? "";
    expect(report).toContain("🔁 Recurrentes del mes: 2 · $35.00 — 1 pagado · 1 pendiente");
    expect(report).not.toContain("📈");
  });
});
