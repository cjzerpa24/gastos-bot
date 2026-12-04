import { env } from "cloudflare:workers";
import type { Api } from "grammy";
import { describe, expect, it } from "vitest";
import { hashNewPassword } from "../../src/app/auth/change-password";
import { registerUser } from "../../src/app/auth/register";
import { monthlySummary } from "../../src/app/expenses/monthly-summary";
import { monthlyReportBatch } from "../../src/app/scheduled/jobs";
import type { Env } from "../../src/env";
import { buildDeps } from "../../src/infra/d1/deps";
import { CRON_DAILY, CRON_MONTHLY, reminderText, runScheduled } from "../../src/scheduled";
import { nextTgId } from "../helpers";

// PLAN 8.3.4: a cron invocation stays within the free plan's 50 queries and 50 subrequests.

/** A D1 binding that counts the statements it prepares (each one is a query). */
function spyDb(db: D1Database) {
  const counter = { queries: 0 };
  const spy = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) => {
          counter.queries++;
          return target.prepare(sql);
        };
      }
      const v: unknown = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
  return { spy, counter };
}

function fakeApi() {
  const sent: { chatId: number; text: string }[] = [];
  const api = {
    sendMessage: (chatId: number, text: string) => {
      sent.push({ chatId, text });
      return Promise.resolve({});
    },
  } as unknown as Api;
  return { api, sent };
}

async function registerMany(n: number, at: Date) {
  const deps = buildDeps(env, () => at);
  const password = await hashNewPassword(deps, "Gastos2026");
  const users: { userId: number; tg: number }[] = [];
  for (let i = 0; i < n; i++) {
    const tg = nextTgId();
    const r = await registerUser(deps, {
      telegramUserId: tg,
      identifier: { kind: "email", value: `budget${String(tg)}@example.com` },
      phoneVerified: false,
      password,
    });
    if (!r.ok) throw new Error(r.error);
    users.push({ userId: r.value.userId, tg });
  }
  return users;
}

describe("cron query and send budget", () => {
  it("monthly reports for 60 users: ≤ 45 queries and ≤ 40 sends per invocation, no duplicates", async () => {
    // Sessions last 30 days: users of other tests are long expired by then.
    const users = await registerMany(60, new Date("2061-01-20T15:00:00Z"));
    const day1 = new Date("2061-02-01T12:00:00Z");
    const mine = new Set(users.map((u) => u.tg));

    const runs: number[][] = [];
    for (let i = 0; i < 2; i++) {
      const { spy, counter } = spyDb(env.DB);
      const deps = buildDeps({ ...env, DB: spy } as Env, () => day1);
      const { api, sent } = fakeApi();
      await runScheduled(CRON_MONTHLY, deps, api);
      expect(counter.queries).toBeLessThanOrEqual(45);
      expect(sent.length).toBeLessThanOrEqual(40);
      runs.push(sent.map((s) => s.chatId).filter((id) => mine.has(id)));
    }
    expect(runs[0]).toHaveLength(40);
    expect(runs[1]).toHaveLength(20);
    expect(new Set([...(runs[0] ?? []), ...(runs[1] ?? [])]).size).toBe(60);

    // A third run (or the daily cron) has nothing left to send.
    const { api, sent } = fakeApi();
    await runScheduled(
      CRON_MONTHLY,
      buildDeps(env, () => day1),
      api,
    );
    await runScheduled(
      CRON_DAILY,
      buildDeps(env, () => new Date("2061-02-01T13:00:00Z")),
      api,
    );
    expect(sent.filter((s) => s.text.startsWith("📊"))).toHaveLength(0);
  });

  it("the daily cron sends at most 40 reminders and stays under the query budget", async () => {
    await registerMany(45, new Date("2062-06-01T15:00:00Z"));
    const { spy, counter } = spyDb(env.DB);
    // Day 2: the monthly reports of May go out first and use the shared send budget.
    const deps = buildDeps({ ...env, DB: spy } as Env, () => new Date("2062-06-02T13:00:00Z"));
    const { api, sent } = fakeApi();
    await runScheduled(CRON_DAILY, deps, api);
    expect(counter.queries).toBeLessThanOrEqual(45);
    expect(sent.length).toBeLessThanOrEqual(44);
    const reminders = sent.filter((s) => s.text === reminderText);
    expect(reminders.length).toBeLessThanOrEqual(40);
  });

  it("the batched report equals the per-user summary", async () => {
    const [u] = await registerMany(1, new Date("2063-03-10T15:00:00Z"));
    if (!u) throw new Error("no user");
    const deps = buildDeps(env, () => new Date("2063-03-10T15:00:00Z"));
    const add = (spentOn: string, cents: number, category: string) =>
      deps.expenses.create({
        userId: u.userId,
        spentOn,
        description: "x",
        category,
        currency: "USD",
        amountCents: cents,
        rateMilli: 300_000,
        amountUsdCents: cents,
        amountVesCents: cents * 300,
        paymentMethod: "Efectivo",
        status: "Pagado",
        note: null,
      });
    await add("2063-02-05", 5000, "Comida");
    await add("2063-03-02", 8000, "Comida");
    await add("2063-03-09", 1500, "Transporte");
    await deps.budgets.upsert({ userId: u.userId, category: "Comida", amountUsdCents: 10000 });

    const at = () => new Date("2063-04-01T12:00:00Z");
    const batchDeps = buildDeps(env, at);
    const batch = await monthlyReportBatch(batchDeps);
    const got = batch.reports.find((r) => r.telegramUserId === u.tg);
    expect(got?.report).toEqual(await monthlySummary(batchDeps, u.userId, "2063-03"));
    expect(got?.report.summary.totalUsdCents).toBe(9500);
    expect(got?.report.changePct).not.toBeNull();
  });
});
