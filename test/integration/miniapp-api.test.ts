import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { makeHarness, registerViaBot } from "../bot-harness";
import { nextTgId } from "../helpers";
import { initDataFor } from "../miniapp-helpers";

const now = new Date("2026-12-02T15:00:00Z");
const nowSec = Math.floor(now.getTime() / 1000);

async function setup() {
  const h = makeHarness({ now: () => now });
  const tg = await registerViaBot(h, nextTgId());
  const auth = `tma ${await initDataFor(tg, env.BOT_TOKEN, nowSec - 60)}`;
  const call = (path: string, init: RequestInit = {}, authorization: string | null = auth) =>
    h.worker.fetch(
      new Request(`https://bot.example.com${path}`, {
        ...init,
        headers: {
          "content-type": "application/json",
          ...(authorization ? { authorization } : {}),
        },
      }),
      env,
    );
  return { h, tg, call };
}

const body = (o: Record<string, unknown>) => ({ method: "POST", body: JSON.stringify(o) });
const validExpense = {
  amount: "25,50",
  currency: "USD",
  description: "almuerzo",
  category: "c3",
  method: "m7",
};

describe("Mini App API auth", () => {
  it("rejects missing or forged initData", async () => {
    const { call } = await setup();
    expect((await call("/api/catalog", {}, null)).status).toBe(401);
    expect((await call("/api/catalog", {}, "tma user=1&hash=00")).status).toBe(401);
    const forged = `tma ${await initDataFor(123, "999:OTHER-BOT", nowSec)}`;
    expect((await call("/api/catalog", {}, forged)).status).toBe(401);
  });

  it("rejects initData older than 24 h", async () => {
    const { call, tg } = await setup();
    const old = `tma ${await initDataFor(tg, env.BOT_TOKEN, nowSec - 25 * 3600)}`;
    expect((await call("/api/catalog", {}, old)).status).toBe(401);
  });

  it("requires an active bot session", async () => {
    const { h, tg, call } = await setup();
    await h.text(tg, "/logout");
    const res = await call("/api/catalog");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Inicia sesión con /login en el bot." });
  });
});

describe("Mini App API endpoints", () => {
  it("serves the catalog with the suggested rate", async () => {
    const { h, tg, call } = await setup();
    await h.text(tg, "/tasa 305,5");
    const data = (await (await call("/api/catalog")).json()) as Record<string, unknown>;
    expect(data.today).toBe("2026-12-02");
    expect(data.rate).toEqual({ rateMilli: 305_500, rateDate: "2026-12-02", source: "own" });
    expect((data.categories as unknown[]).length).toBe(14);
    expect((data.methods as unknown[]).length).toBe(10);
  });

  it("creates expenses and lists/summarizes them", async () => {
    const { h, tg, call } = await setup();
    const created = await call("/api/expenses", body(validExpense));
    expect(created.status).toBe(201);
    const { expense } = (await created.json()) as { expense: { id: number; amountCents: number } };
    expect(expense.amountCents).toBe(2550);

    const list = (await (await call("/api/expenses?month=2026-12")).json()) as {
      expenses: { id: number }[];
    };
    expect(list.expenses.map((e) => e.id)).toEqual([expense.id]);

    const summary = (await (await call("/api/summary")).json()) as {
      label: string;
      summary: { totalUsdCents: number };
    };
    expect(summary.label).toBe("diciembre 2026");
    expect(summary.summary.totalUsdCents).toBe(2550);
    expect((await h.text(tg, "/ultimos")).replies[0]).toContain(`#${expense.id}`);
  });

  it("validates input with Spanish messages", async () => {
    const { call } = await setup();
    const cases: [Record<string, unknown>, string][] = [
      [{ ...validExpense, amount: "0" }, "Monto inválido"],
      [{ ...validExpense, currency: "EUR" }, "Moneda inválida"],
      [{ ...validExpense, rate: "abc" }, "Tasa inválida"],
      [{ ...validExpense, date: "31/02" }, "Fecha inválida"],
      [{ ...validExpense, description: " " }, "descripción"],
      [{ ...validExpense, category: "zz" }, "categoría"],
      [{ ...validExpense, method: "zz" }, "método"],
      [{ ...validExpense, status: "Raro" }, "Estado"],
      [{ ...validExpense, currency: "VES" }, "No tengo tasa"],
    ];
    for (const [payload, msg] of cases) {
      const res = await call("/api/expenses", body(payload));
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toContain(msg);
    }
    expect((await call("/api/expenses", { method: "POST", body: "{" })).status).toBe(400);
    expect((await call("/api/expenses", { method: "POST", body: "x".repeat(5000) })).status).toBe(
      413,
    );
    expect((await call("/api/summary?month=13")).status).toBe(400);
    expect((await call("/api/unknown")).status).toBe(404);
  });

  it("accepts rate, date, status and note", async () => {
    const { call } = await setup();
    const res = await call(
      "/api/expenses",
      body({
        ...validExpense,
        currency: "VES",
        amount: "1.000",
        rate: "250",
        date: "2026-11-30",
        status: "Pendiente",
        note: "x",
      }),
    );
    const { expense } = (await res.json()) as { expense: Record<string, unknown> };
    expect(expense).toMatchObject({
      amountUsdCents: 400,
      spentOn: "2026-11-30",
      status: "Pendiente",
      note: "x",
    });
  });

  it("never exposes another user's data", async () => {
    const { h, call } = await setup();
    const other = await registerViaBot(h, nextTgId());
    await h.text(other, "/g 99 usd secreto #otros @zelle");
    const list = (await (await call("/api/expenses")).json()) as { expenses: unknown[] };
    expect(list.expenses).toEqual([]);
  });
});
