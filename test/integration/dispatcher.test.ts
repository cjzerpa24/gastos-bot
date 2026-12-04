import { env } from "cloudflare:workers";
import type { Api } from "grammy";
import { describe, expect, it } from "vitest";
import type { MarketRateSource } from "../../src/app/rates/market-rates";
import { alertAdmin, dispatch, type Job } from "../../src/app/scheduled/dispatcher";
import { buildDeps } from "../../src/infra/d1/deps";
import { CRON_DAILY, CRON_MARKET, reminderText, runScheduled } from "../../src/scheduled";
import { makeHarness, registerViaBot } from "../bot-harness";
import { nextTgId } from "../helpers";

let seq = 0;
const uniq = (name: string) => `test.${name}.${String(++seq)}`;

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

describe("dispatch", () => {
  const deps = buildDeps(env, () => new Date("2050-01-10T13:00:00Z"));

  it("runs jobs in order, skips the ones already ok and keeps going after an error", async () => {
    const order: string[] = [];
    const [a, b, c] = [uniq("a"), uniq("b"), uniq("c")];
    const job = (name: string, fail = false): Job => ({
      name,
      run: () => {
        order.push(name);
        return fail ? Promise.reject(new Error("boom")) : Promise.resolve({ detail: "fine" });
      },
    });
    const first = await dispatch(deps, [job(a), job(b, true), job(c)]);
    expect(order).toEqual([a, b, c]);
    expect(first.map((r) => r.status)).toEqual(["ok", "error", "ok"]);

    // Second run of the same day: only the failed one runs again.
    order.length = 0;
    const second = await dispatch(deps, [job(a), job(b), job(c)]);
    expect(order).toEqual([b]);
    expect(second.map((r) => r.status)).toEqual(["skipped", "ok", "skipped"]);
  });

  it("retryOnly jobs only resume a failed or unfinished run", async () => {
    const name = uniq("retry");
    let runs = 0;
    const job = (fail: boolean, retryOnly: boolean): Job => ({
      name,
      retryOnly,
      run: () => {
        runs++;
        return fail ? Promise.reject(new Error("x")) : Promise.resolve(undefined);
      },
    });
    expect((await dispatch(deps, [job(false, true)]))[0]?.status).toBe("skipped"); // never started
    await dispatch(deps, [job(true, false)]);
    expect((await dispatch(deps, [job(false, true)]))[0]?.status).toBe("ok");
    expect((await dispatch(deps, [job(false, true)]))[0]?.status).toBe("skipped");
    expect(runs).toBe(2);
  });

  it("a partial run stays open and the next run continues it", async () => {
    const name = uniq("partial");
    let left = 2;
    const job: Job = {
      name,
      run: () => Promise.resolve({ done: --left === 0 }),
    };
    expect((await dispatch(deps, [job]))[0]?.status).toBe("partial");
    expect((await dispatch(deps, [{ ...job, retryOnly: true }]))[0]?.status).toBe("ok");
    expect((await dispatch(deps, [job]))[0]?.status).toBe("skipped");
  });

  it("alerts the admin once per job and day", async () => {
    const name = uniq("alert");
    const texts: string[] = [];
    const notify = (t: string) => {
      texts.push(t);
      return Promise.resolve();
    };
    const failing: Job = { name, run: () => Promise.reject(new Error("db down")) };
    await dispatch(deps, [failing], notify);
    await dispatch(deps, [failing], notify);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain(`«${name}» falló (10/01/2050)`);
    expect(texts[0]).toContain("db down");

    // A new day alerts again; no notifier means no alert.
    const nextDay = buildDeps(env, () => new Date("2050-01-11T13:00:00Z"));
    await dispatch(nextDay, [failing], notify);
    expect(texts).toHaveLength(2);
    expect(await alertAdmin(deps, null, uniq("none"), "x")).toBe(false);
  });

  it("alertAfter waits for consecutive errors in the family", async () => {
    const [am, pm] = [uniq("am"), uniq("pm")];
    const texts: string[] = [];
    const notify = (t: string) => {
      texts.push(t);
      return Promise.resolve();
    };
    const mk = (name: string, fail: boolean): Job => ({
      name,
      alertAfter: 2,
      alertFamily: [am, pm],
      run: () => (fail ? Promise.reject(new Error("http_503")) : Promise.resolve(undefined)),
    });
    await dispatch(deps, [mk(am, true)], notify);
    expect(texts).toHaveLength(0);
    const later = buildDeps(env, () => new Date("2050-01-10T21:30:00Z"));
    await dispatch(later, [mk(pm, true)], notify);
    expect(texts).toHaveLength(1);
  });
});

describe("scheduled crons through the dispatcher", () => {
  it("running the daily cron twice does not send the reminder twice", async () => {
    const now = new Date("2051-02-03T13:00:00Z");
    const h = makeHarness({ now: () => now });
    const tg = await registerViaBot(h, nextTgId());
    const start = h.calls.length;
    await h.worker.scheduled({ cron: CRON_DAILY }, env);
    await h.worker.scheduled({ cron: CRON_DAILY }, env);
    const reminders = h.calls
      .slice(start)
      .filter((c) => c.payload.text === reminderText && c.payload.chat_id === tg);
    expect(reminders).toHaveLength(1);
  });

  it("MontosVE failing in the morning and the evening alerts the admin once", async () => {
    const failing: MarketRateSource = {
      fetchLatest: () => Promise.reject(new Error("montosve_http_503")),
    };
    const { api, sent } = fakeApi();
    const admin = 777;
    const morning = buildDeps(env, () => new Date("2052-04-04T13:00:00Z"));
    await runScheduled(CRON_DAILY, morning, api, { market: failing, adminTelegramId: admin });
    expect(sent.filter((s) => s.chatId === admin)).toHaveLength(0);
    const evening = buildDeps(env, () => new Date("2052-04-04T21:30:00Z"));
    await runScheduled(CRON_MARKET, evening, api, { market: failing, adminTelegramId: admin });
    await runScheduled(CRON_MARKET, evening, api, { market: failing, adminTelegramId: admin });
    const alerts = sent.filter((s) => s.chatId === admin);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.text).toContain("rates.pm");
  });
});

describe("suspicious market rates", () => {
  it("are not stored and alert the admin once a day", async () => {
    const quote = (rateMilli: number, rateDate: string) => ({
      market: "bcv" as const,
      pair: "USD/VES" as const,
      rateDate,
      rateMilli,
      sourceUpdatedAt: `${rateDate}T01:00:00.000Z`,
    });
    const deps = buildDeps(env, () => new Date("2053-09-09T13:00:00Z"));
    await deps.marketRates.upsert(quote(934_295, "2053-09-08"));
    const bad: MarketRateSource = {
      fetchLatest: () => Promise.resolve([quote(9_342_950, "2053-09-09")]),
    };
    const { api, sent } = fakeApi();
    const admin = 778;
    await runScheduled(CRON_DAILY, deps, api, { market: bad, adminTelegramId: admin });
    const pm = buildDeps(env, () => new Date("2053-09-09T21:30:00Z"));
    await runScheduled(CRON_MARKET, pm, api, { market: bad, adminTelegramId: admin });

    const alerts = sent.filter((s) => s.chatId === admin);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.text).toContain("descarté una tasa sospechosa");
    expect(alerts[0]?.text).toContain("9.342,95 Bs (la anterior: 934,295 Bs)");
    expect(
      (await deps.marketRates.latestBetween("bcv", "USD/VES", "2053-09-01", "2053-09-30"))
        ?.rateMilli,
    ).toBe(934_295);
  });
});
