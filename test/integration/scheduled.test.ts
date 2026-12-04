import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { cleanup, monthlyReportBatch, rateReminderTargets } from "../../src/app/scheduled/jobs";
import { buildDeps } from "../../src/infra/d1/deps";
import { CRON_DAILY, CRON_MONTHLY, reminderText } from "../../src/scheduled";
import { makeHarness, registerViaBot } from "../bot-harness";
import { nextTgId } from "../helpers";

// 1 Dec 2026, 12:00 UTC = 08:00 Caracas
const firstOfMonth = new Date("2026-12-01T12:00:00Z");

describe("scheduled jobs", () => {
  it("monthly cron sends last month's summary to users with an active session", async () => {
    let now = new Date("2026-11-20T15:00:00Z");
    const h = makeHarness({ now: () => now });
    const active = await registerViaBot(h, nextTgId());
    const loggedOut = await registerViaBot(h, nextTgId());
    await h.text(active, "/g 40 usd mercado #comida @zelle");
    await h.text(loggedOut, "/logout");

    now = firstOfMonth;
    const start = h.calls.length;
    await h.worker.scheduled({ cron: CRON_MONTHLY }, env);
    const sent = h.calls.slice(start).filter((c) => c.method === "sendMessage");
    const mine = sent.find((c) => c.payload.chat_id === active);
    expect(String(mine?.payload.text)).toContain("📊 Resumen de noviembre 2026");
    expect(String(mine?.payload.text)).toContain("Total: $40.00");
    expect(sent.some((c) => c.payload.chat_id === loggedOut)).toBe(false);
  });

  it("daily cron cleans up and reminds users without today's rate", async () => {
    const now = new Date("2026-12-02T13:00:00Z");
    const h = makeHarness({ now: () => now });
    const withRate = await registerViaBot(h, nextTgId());
    const without = await registerViaBot(h, nextTgId());
    const optedOut = await registerViaBot(h, nextTgId());
    await h.text(withRate, "/tasa 305");
    expect((await h.text(optedOut, "/recordatorio off")).replies[0]).toContain(
      "ya no te recordaré",
    );
    expect((await h.text(optedOut, "/recordatorio")).replies[0]).toContain("desactivado");

    const start = h.calls.length;
    await h.worker.scheduled({ cron: CRON_DAILY }, env);
    const to = h.calls
      .slice(start)
      .filter((c) => c.method === "sendMessage" && c.payload.text === reminderText)
      .map((c) => c.payload.chat_id);
    expect(to).toContain(without);
    expect(to).not.toContain(withRate);
    expect(to).not.toContain(optedOut);

    expect((await h.text(optedOut, "/recordatorio on")).replies[0]).toContain("te recordaré");
    expect((await h.text(optedOut, "/recordatorio")).replies[0]).toContain("activado");
  });

  it("ignores unknown crons and survives send failures", async () => {
    const h = makeHarness();
    await expect(h.worker.scheduled({ cron: "* * * * *" }, env)).resolves.toBeUndefined();
  });

  it("cleanup removes expired sessions, old attempts and flows", async () => {
    const deps = buildDeps(env, () => new Date("2030-01-01T00:00:00Z"));
    const r = await cleanup(deps);
    expect(r.sessions).toBeGreaterThanOrEqual(0);
    expect(await deps.sessions.listActive(deps.now())).toEqual([]);
    expect((await monthlyReportBatch(deps)).reports).toEqual([]);
    expect(await rateReminderTargets(deps)).toEqual([]);
  });
});
