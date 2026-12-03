import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { MarketRateSource } from "../../src/app/rates/market-rates";
import type { MarketQuote } from "../../src/domain/market-rates";
import { CRON_DAILY, CRON_MARKET, reminderText } from "../../src/scheduled";
import { makeHarness, registerViaBot } from "../bot-harness";
import { nextTgId } from "../helpers";

// Each test uses its own dates: market_rates is shared by all users.
function quotes(bcvDate: string, p2pDate: string, usd = 934_295): MarketQuote[] {
  return [
    {
      market: "bcv",
      pair: "USD/VES",
      rateDate: bcvDate,
      rateMilli: usd,
      sourceUpdatedAt: `${bcvDate}T01:00:00.000Z`,
    },
    {
      market: "bcv",
      pair: "EUR/VES",
      rateDate: bcvDate,
      rateMilli: 1_014_664,
      sourceUpdatedAt: `${bcvDate}T01:00:00.000Z`,
    },
    {
      market: "binance_p2p",
      pair: "USDT/VES",
      rateDate: p2pDate,
      rateMilli: 1_079_803,
      sourceUpdatedAt: `${p2pDate}T23:00:00.000Z`,
    },
  ];
}

const fixed = (q: MarketQuote[]): MarketRateSource => ({ fetchLatest: () => Promise.resolve(q) });
const failing: MarketRateSource = {
  fetchLatest: () => Promise.reject(new Error("montosve_http_503")),
};

describe("market rates in the bot", () => {
  it("the market cron stores the rates; /tasa, /mercado and /g use them", async () => {
    // 3 Mar 2040, 21:30 UTC = 17:30 Caracas.
    const now = new Date("2040-03-03T21:30:00Z");
    const h = makeHarness({ now: () => now, market: fixed(quotes("2040-03-03", "2040-03-03")) });
    const tg = await registerViaBot(h, nextTgId());
    await h.worker.scheduled({ cron: CRON_MARKET }, env);

    const tasa = (await h.text(tg, "/tasa")).replies[0] ?? "";
    expect(tasa).toContain("No cargaste tasa de hoy: tus gastos usan la BCV.");
    expect(tasa).toContain("📊 Tasas del 03/03/2040");
    expect(tasa).toContain("• BCV dólar: 934,295 Bs");
    expect(tasa).toContain("• BCV euro: 1.014,664 Bs (1 € = 1,0860 $)");
    expect(tasa).toContain("• USDT Binance P2P: 1.079,803 Bs");

    const g = (await h.text(tg, "/g 10 usd pan comida pm")).replies[0] ?? "";
    expect(g).toContain("$10.00 → Bs. 9.342,95 (tasa BCV 934,295)");
    const ves = (await h.text(tg, "/g 934,30 bs pan comida pm")).replies[0] ?? "";
    expect(ves).toContain("Bs. 934,30 → $1.00 (tasa BCV 934,295)");

    // Own rate wins.
    await h.text(tg, "/tasa 950");
    expect((await h.text(tg, "/g 10 usd pan comida pm")).replies[0]).toContain("(tasa 950,00)");
    const mine = (await h.text(tg, "/tasa")).replies[0] ?? "";
    expect(mine).toContain("💱 Tu tasa de hoy: 950,00 Bs/USD");
    expect(mine).toContain("• BCV dólar: 934,295 Bs");

    const history = (await h.text(tg, "/mercado")).replies[0] ?? "";
    expect(history).toContain("📊 Tasas por día (Bs.)");
    expect(history).toContain("03/03 · $ 934,295 · € 1.014,664 · USDT 1.079,803");
  });

  it("/mercado without data and with a bad argument", async () => {
    const now = new Date("2041-01-10T15:00:00Z");
    const h = makeHarness({ now: () => now });
    const tg = await registerViaBot(h, nextTgId());
    expect((await h.text(tg, "/mercado")).replies[0]).toContain("Aún no tengo tasas del mercado");
    expect((await h.text(tg, "/mercado mucho")).replies[0]).toContain("Ejemplo: /mercado 15");
  });

  it("the daily cron refreshes first and skips the reminder when the BCV rate is in", async () => {
    const now = new Date("2042-05-05T13:00:00Z");
    const h = makeHarness({ now: () => now, market: fixed(quotes("2042-05-05", "2042-05-05")) });
    const tg = await registerViaBot(h, nextTgId());
    const start = h.calls.length;
    await h.worker.scheduled({ cron: CRON_DAILY }, env);
    const reminders = h.calls
      .slice(start)
      .filter((c) => c.payload.text === reminderText && c.payload.chat_id === tg);
    expect(reminders).toHaveLength(0);
  });

  it("if the provider fails, the reminder is still sent and /tasa works as before", async () => {
    const now = new Date("2043-07-07T13:00:00Z");
    const h = makeHarness({ now: () => now, market: failing });
    const tg = await registerViaBot(h, nextTgId());
    const start = h.calls.length;
    await h.worker.scheduled({ cron: CRON_DAILY }, env);
    expect(
      h.calls.slice(start).some((c) => c.payload.text === reminderText && c.payload.chat_id === tg),
    ).toBe(true);
    expect((await h.text(tg, "/tasa")).replies[0]).toBe(
      "💱 Aún no cargaste ninguna tasa. Envíala así: /tasa 305,50",
    );
    // The market cron does not throw either.
    await expect(h.worker.scheduled({ cron: CRON_MARKET }, env)).resolves.toBeUndefined();
  });
});
