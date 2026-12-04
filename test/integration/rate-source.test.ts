import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { rateSourceLabel } from "../../src/app/expenses/export-csv";
import { backfillMissingRates } from "../../src/app/rates/backfill";
import { saveRate } from "../../src/app/rates/set-rate";
import { buildDeps } from "../../src/infra/d1/deps";
import { makeHarness, registerViaBot } from "../bot-harness";
import { expense, insertUser, nextTgId } from "../helpers";

// PLAN 8.9: each expense records where its rate came from. Dates are unique per test.

async function latestSources(tg: number) {
  const { results } = await env.DB.prepare(
    `SELECT e.rate_source AS s FROM expenses e JOIN users u ON u.id = e.user_id
     WHERE u.telegram_user_id = ?1 ORDER BY e.user_seq`,
  )
    .bind(tg)
    .all<{ s: string | null }>();
  return results.map((r) => r.s);
}

describe("rate source", () => {
  it("registerExpense stores explicit, exact, bcv and recent", async () => {
    let now = new Date("2080-06-10T15:00:00Z");
    const h = makeHarness({ now: () => now });
    const tg = await registerViaBot(h, nextTgId());
    const deps = buildDeps(env, () => now);

    await h.text(tg, "/g 10 usd pan comida efectivo t=500"); // explicit
    await h.text(tg, "/tasa 510");
    await h.text(tg, "/g 10 usd pan comida efectivo"); // exact
    now = new Date("2080-06-11T15:00:00Z");
    await h.text(tg, "/g 10 usd pan comida efectivo"); // recent (yesterday's own rate)
    await deps.marketRates.upsert({
      market: "bcv",
      pair: "USD/VES",
      rateDate: "2080-06-11",
      rateMilli: 520_000,
      sourceUpdatedAt: "2080-06-11T01:00:00.000Z",
    });
    await h.text(tg, "/g 10 usd pan comida efectivo"); // bcv
    expect(await latestSources(tg)).toEqual(["explicit", "exact", "recent", "bcv"]);

    // /resumen shows the mix when BCV and own rates are both used.
    const summary = (await h.text(tg, "/resumen")).replies[0] ?? "";
    expect(summary).toContain("💱 Tasas usadas: 1 BCV · 3 propias");
  });

  it("the /tasa backfill stores exact; the market backfill stores the resolved source", async () => {
    const u = await insertUser();
    const deps = buildDeps(env, () => new Date("2081-03-05T21:30:00Z"));
    const a = await deps.expenses.create(
      expense(u.id, { spentOn: "2081-03-04", rateMilli: null, amountVesCents: null }),
    );
    const b = await deps.expenses.create(
      expense(u.id, { spentOn: "2081-03-05", rateMilli: null, amountVesCents: null }),
    );
    await saveRate(deps, u.id, "2081-03-04", 600_000);
    expect((await deps.expenses.findByNumber(u.id, a.number))?.rateSource).toBe("exact");

    await deps.marketRates.upsert({
      market: "bcv",
      pair: "USD/VES",
      rateDate: "2081-03-05",
      rateMilli: 610_000,
      sourceUpdatedAt: "2081-03-05T01:00:00.000Z",
    });
    await backfillMissingRates(deps);
    expect(await deps.expenses.findByNumber(u.id, b.number)).toMatchObject({
      rateMilli: 610_000,
      rateSource: "bcv",
    });
  });

  it("an expense without a rate stores no source", async () => {
    const u = await insertUser();
    const deps = buildDeps(env);
    const e = await deps.expenses.create(
      expense(u.id, { rateMilli: null, amountVesCents: null, rateSource: "bcv" }),
    );
    expect(e.rateSource).toBeNull();
  });

  it("CSV labels", () => {
    expect(rateSourceLabel({ rateMilli: null, rateSource: null })).toBe("");
    expect(rateSourceLabel({ rateMilli: 1, rateSource: null })).toBe("Anterior");
    expect(rateSourceLabel({ rateMilli: 1, rateSource: "bcv" })).toBe("BCV");
    expect(rateSourceLabel({ rateMilli: 1, rateSource: "exact" })).toBe("Propia del día");
    expect(rateSourceLabel({ rateMilli: 1, rateSource: "recent" })).toBe(
      "Propia de un día anterior",
    );
    expect(rateSourceLabel({ rateMilli: 1, rateSource: "explicit" })).toBe("Indicada al registrar");
  });
});
