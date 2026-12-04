import { describe, expect, it } from "vitest";
import { msgRateInput } from "../../src/bot/flows/rate-input";
import { ANON_MENU, MENU, MN } from "../../src/bot/menu";
import { makeHarness, registerViaBot, type ApiCall } from "../bot-harness";
import { nextTgId } from "../helpers";

type Markup = {
  keyboard?: { text: string }[][];
  inline_keyboard?: { text: string; callback_data?: string }[][];
  remove_keyboard?: boolean;
};

const markupOf = (calls: ApiCall[]): Markup | undefined =>
  calls.filter((c) => c.method === "sendMessage").at(-1)?.payload.reply_markup as
    Markup | undefined;
const labels = (m: Markup | undefined) => m?.keyboard?.flat().map((b) => b.text) ?? [];
const buttons = (m: Markup | undefined) =>
  m?.inline_keyboard?.flat().map((b) => [b.text, b.callback_data]) ?? [];
const edited = (calls: ApiCall[]) =>
  calls.find((c) => c.method === "editMessageText")?.payload.text;
const callbacks = (m: Markup | undefined) =>
  m?.inline_keyboard?.flat().map((b) => b.callback_data) ?? [];

describe("button menu", () => {
  it("logged out: /start shows the public menu and its buttons work without a session", async () => {
    const h = makeHarness();
    const tg = nextTgId();
    const start = await h.text(tg, "/start");
    expect(labels(markupOf(start.calls))).toEqual(Object.values(ANON_MENU));

    const login = await h.text(tg, ANON_MENU.login);
    expect(login.replies[0]).toContain("Escribe tu email o teléfono");
    // Another menu tap cancels the login in progress and starts the new action.
    const reg = await h.text(tg, ANON_MENU.register);
    expect(reg.replies.join("\n")).not.toContain("Inicia sesión");
    expect((await h.text(tg, ANON_MENU.recover)).replies[0]).not.toContain("Inicia sesión");

    // Private buttons still need a session.
    const blocked = await h.text(tg, MENU.expense);
    expect(blocked.replies[0]).toContain("Inicia sesión");
    expect(labels(markupOf(blocked.calls))).toEqual(Object.values(ANON_MENU));
  });

  it("shows the main menu after registering and after logging in; logout brings back the public one", async () => {
    const h = makeHarness();
    const tg = nextTgId();
    await h.text(tg, "/registro");
    await h.text(tg, "INVITE123");
    await h.text(tg, `user${tg}@example.com`);
    await h.text(tg, "⏭ Omitir");
    await h.text(tg, "Gastos2026");
    const created = await h.text(tg, "Gastos2026");
    expect(labels(markupOf(created.calls))).toEqual(Object.values(MENU));

    const out = await h.callback(tg, MN.logout);
    expect(out.replies).toContain("👋 Sesión cerrada.");
    expect(labels(markupOf(out.calls))).toEqual(Object.values(ANON_MENU));

    await h.text(tg, ANON_MENU.login);
    await h.text(tg, `user${tg}@example.com`);
    const inn = await h.text(tg, "Gastos2026");
    expect(inn.replies[0]).toContain("✅ Sesión iniciada");
    expect(labels(markupOf(inn.calls))).toEqual(Object.values(MENU));
    expect((await h.text(tg, "/menu")).replies[0]).toContain("Elige una opción");
  });

  it("➕ Nuevo gasto asks amount, currency (buttons) and description", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    expect((await h.text(tg, MENU.expense)).replies[0]).toContain("¿Cuánto gastaste?");

    expect((await h.text(tg, "mucho")).replies[0]).toContain("Ejemplo: 25 o 12.000 bs");
    const amount = await h.text(tg, "25");
    expect(amount.replies[0]).toBe("¿En qué moneda?");
    expect(callbacks(markupOf(amount.calls))).toEqual([MN.currencyUsd, MN.currencyVes]);

    const cur = await h.callback(tg, MN.currencyUsd);
    expect(cur.replies[0]).toContain("$25.00. ¿En qué fue?");
    // A second tap on the old button does nothing.
    expect((await h.callback(tg, MN.currencyVes)).replies).toEqual([]);

    const done = await h.text(tg, "almuerzo comida efectivo");
    expect(done.replies[0]).toContain("✅ Gasto #1 registrado");
    expect(done.replies[0]).toContain("$25.00");
  });

  it("the currency can be typed, the amount can carry it, or the whole expense at once", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    await h.text(tg, MENU.expense);
    await h.text(tg, "10");
    expect((await h.text(tg, "dólares?")).replies[0]).toBe("¿En qué moneda?");
    expect((await h.text(tg, "usd")).replies[0]).toContain("$10.00. ¿En qué fue?");
    expect((await h.text(tg, "pan comida pm")).replies[0]).toContain("✅ Gasto #1 registrado");

    await h.text(tg, MENU.expense);
    expect((await h.text(tg, "1.000 bs")).replies[0]).toContain("Bs. 1.000,00. ¿En qué fue?");
    await h.text(tg, MENU.expense); // a menu tap restarts the flow
    expect((await h.text(tg, "5 usd cafe comida efectivo")).replies[0]).toContain(
      "✅ Gasto #2 registrado",
    );
  });

  it("a menu tap in the middle of a flow cancels it", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    await h.text(tg, MENU.expense);
    await h.text(tg, "25");
    const latest = await h.text(tg, MENU.latest);
    expect(latest.replies[0]).not.toBe("¿En qué moneda?");
    // The flow is gone: the currency button is stale now.
    expect((await h.callback(tg, MN.currencyUsd)).replies).toEqual([]);
  });

  it("💱 Tasas → ✏️ Cargar una tasa → Hoy asks the value and saves it", async () => {
    const now = new Date("2045-04-10T15:00:00Z");
    const h = makeHarness({ now: () => now });
    const tg = await registerViaBot(h, nextTgId());
    const rates = await h.text(tg, MENU.rates);
    expect(callbacks(markupOf(rates.calls))).toEqual([MN.setRate, MN.market]);

    const ask = await h.callback(tg, MN.setRate);
    expect(ask.replies[0]).toBe(msgRateInput.askDate);
    expect(buttons(markupOf(ask.calls))).toEqual([
      ["Hoy · 10/04", MN.rateToday],
      ["Ayer · 09/04", MN.rateYesterday],
      ["📅 Otra fecha", MN.rateOther],
    ]);
    const today = await h.callback(tg, MN.rateToday);
    expect(edited(today.calls)).toBe(msgRateInput.askValue("2045-04-10"));
    expect((await h.text(tg, "abc")).replies[0]).toContain("305,50");
    expect((await h.text(tg, "305,50")).replies[0]).toBe("✅ Tasa del 10/04/2045: 305,50 Bs/USD");
    expect((await h.text(tg, "/tasa")).replies[0]).toContain("305,50");
  });

  it("✏️ Cargar una tasa: ayer, a typed date, and the errors", async () => {
    const now = new Date("2045-04-10T15:00:00Z");
    const h = makeHarness({ now: () => now });
    const tg = await registerViaBot(h, nextTgId());

    await h.callback(tg, MN.setRate);
    expect(edited((await h.callback(tg, MN.rateYesterday)).calls)).toBe(
      msgRateInput.askValue("2045-04-09"),
    );
    expect((await h.text(tg, "300")).replies[0]).toBe("✅ Tasa del 09/04/2045: 300,00 Bs/USD");

    // An expense of 02/04 saved without a rate will get it.
    await h.text(tg, "/g 10 usd pan comida efectivo d=2045-04-02");
    await h.callback(tg, MN.setRate);
    expect(edited((await h.callback(tg, MN.rateOther)).calls)).toBe(msgRateInput.askTypedDate);
    expect((await h.text(tg, "mañana")).replies[0]).toBe(msgRateInput.invalidDate);
    expect((await h.text(tg, "20/04/2045")).replies[0]).toBe(msgRateInput.futureDate);
    expect((await h.text(tg, "02/04")).replies[0]).toBe(msgRateInput.askValue("2045-04-02"));
    expect((await h.text(tg, "250")).replies[0]).toBe(
      "✅ Tasa del 02/04/2045: 250,00 Bs/USD\n🔄 Completé 1 gasto de ese día que no tenía tasa.",
    );
    expect((await h.text(tg, "/tasa d=02/04")).replies[0]).toContain("250,00");

    // Date buttons outside the flow are stale.
    const stale = await h.callback(tg, MN.rateToday);
    expect(stale.calls.find((c) => c.method === "answerCallbackQuery")?.payload.text).toBe(
      msgRateInput.expired,
    );
  });

  it("📊 Resumen offers the previous month; ⚙️ Más lists the other actions", async () => {
    const now = new Date("2046-06-15T15:00:00Z");
    const h = makeHarness({ now: () => now });
    const tg = await registerViaBot(h, nextTgId());
    const sum = await h.text(tg, MENU.summary);
    expect(sum.replies[0]).toContain("📊 Resumen de");
    expect(callbacks(markupOf(sum.calls))).toEqual([MN.previousSummary, MN.web]);
    const prev = await h.callback(tg, MN.previousSummary);
    expect(prev.replies[0]).toContain("📊 Resumen de");
    expect(prev.replies[0]).not.toBe(sum.replies[0]);

    const more = await h.text(tg, MENU.more);
    expect(callbacks(markupOf(more.calls))).toEqual([
      MN.categories,
      MN.methods,
      MN.market,
      MN.reminder,
      MN.budgets,
      MN.recurring,
      MN.profile,
      MN.password,
      MN.app,
      MN.web,
      MN.help,
      MN.logout,
    ]);
    expect((await h.callback(tg, MN.categories)).replies[0]).toBeTruthy();
    expect((await h.callback(tg, MN.methods)).replies[0]).toBeTruthy();
    expect((await h.callback(tg, MN.market)).replies[0]).toContain("Aún no tengo tasas");
    expect((await h.callback(tg, MN.help)).replies[0]).toBeTruthy();
    expect((await h.callback(tg, MN.profile)).replies[0]).toBeTruthy();
    expect((await h.callback(tg, MN.app)).replies[0]).toBeTruthy();
    expect((await h.callback(tg, MN.password)).replies[0]).toBeTruthy();
    await h.text(tg, "/cancelar");
    expect((await h.text(tg, MENU.latest)).replies[0]).toBeTruthy();
    expect((await h.text(tg, MENU.export)).calls.length).toBeGreaterThan(0);
  });

  it("🔔 Recordatorio shows the state and toggles it", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    const show = await h.callback(tg, MN.reminder);
    const on = show.replies[0]?.includes("activado") && !show.replies[0].includes("desactivado");
    const toggle = on ? MN.reminderOff : MN.reminderOn;
    expect(callbacks(markupOf(show.calls))).toEqual([toggle]);

    const t = await h.callback(tg, toggle);
    const edit = t.calls.find((c) => c.method === "editMessageText");
    expect(edit?.payload.text).toContain(on ? "🔕 desactivado" : "🔔 activado");
    const again = await h.callback(tg, MN.reminder);
    expect(again.replies[0]).toContain(on ? "🔕 desactivado" : "🔔 activado");
  });

  it("logged-out taps on inline menu buttons ask to log in", async () => {
    const h = makeHarness();
    const tg = nextTgId();
    const r = await h.callback(tg, MN.categories);
    const answer = r.calls.find((c) => c.method === "answerCallbackQuery");
    expect(answer?.payload.text).toContain("Inicia sesión");
  });
});
