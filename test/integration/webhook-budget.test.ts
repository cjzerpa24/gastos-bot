import { describe, expect, it } from "vitest";
import { msgBudget } from "../../src/bot/commands/budget";
import { MN } from "../../src/bot/menu";
import { makeHarness, registerViaBot, type ApiCall } from "../bot-harness";
import { nextTgId } from "../helpers";

const callbacksOf = (calls: ApiCall[]) =>
  (
    calls.filter((c) => c.method === "sendMessage").at(-1)?.payload.reply_markup as
      { inline_keyboard?: { callback_data?: string }[][] } | undefined
  )?.inline_keyboard
    ?.flat()
    .map((b) => b.callback_data) ?? [];

// 15 Dec 2026, 15:00 Caracas.
const now = new Date("2026-12-15T19:00:00Z");

describe("budgets in the bot", () => {
  it("/presupuesto sets budgets and expenses alert at 80 % and 100 %", async () => {
    const h = makeHarness({ now: () => now });
    const tg = await registerViaBot(h, nextTgId());

    const empty = await h.text(tg, "/presupuesto");
    expect(empty.replies[0]).toBe(msgBudget.empty);
    expect(callbacksOf(empty.calls)).toEqual([MN.budgetAdd]);

    expect((await h.text(tg, "/presupuesto comida 300")).replies[0]).toBe(
      "✅ Presupuesto de Alimentación: $300.00 al mes.\n\n" +
        "🟢 Alimentación\n   ░░░░░░░░░░ 0 % · $0.00 de $300.00 · quedan $300.00",
    );

    const a = await h.text(tg, "/g 200 usd mercado comida efectivo");
    expect(a.replies).toHaveLength(1);
    const b = await h.text(tg, "45 usd carne comida efectivo"); // plain text works too
    expect(b.replies[0]).toContain("✅ Gasto #2 registrado");
    expect(b.replies[1]).toBe(
      "🟡 Vas por el 80 % del presupuesto de Alimentación de diciembre: $245.00 de $300.00 (81 %).",
    );
    expect((await h.text(tg, "/g 10 usd pan comida efectivo")).replies).toHaveLength(1);
    const c = await h.text(tg, "/g 55 usd queso comida efectivo");
    expect(c.replies[1]).toBe(
      "🔴 Llegaste al presupuesto de Alimentación de diciembre: $310.00 de $300.00 (103 %).",
    );
    // An expense of last month does not alert this month's budget.
    expect((await h.text(tg, "/g 500 usd viejo comida efectivo d=2026-11-20")).replies[1]).toBe(
      "🔴 Llegaste al presupuesto de Alimentación de noviembre: $500.00 de $300.00 (166 %).",
    );

    const list = (await h.text(tg, "/presupuesto")).replies[0] ?? "";
    expect(list).toContain("🎯 Presupuestos de diciembre 2026");
    expect(list).toContain(
      "🔴 Alimentación\n   ▓▓▓▓▓▓▓▓▓▓ 103 % · $310.00 de $300.00 · te pasaste $10.00",
    );
  });

  it("alerts after picking the category with buttons too", async () => {
    const h = makeHarness({ now: () => now });
    const tg = await registerViaBot(h, nextTgId());
    await h.text(tg, "/presupuesto salud 10");
    await h.text(tg, "/g 9 usd pastillas"); // no category or method: buttons
    await h.callback(tg, "dc:c5");
    const done = await h.callback(tg, "dm:m1");
    expect(done.replies[0]).toContain("✅ Gasto #1 registrado");
    expect(done.replies[1]).toBe(
      "🟡 Vas por el 80 % del presupuesto de Salud de diciembre: $9.00 de $10.00 (90 %).",
    );
  });

  it("removes budgets and explains bad input", async () => {
    const h = makeHarness({ now: () => now });
    const tg = await registerViaBot(h, nextTgId());
    await h.text(tg, "/presupuesto comida 300");
    expect((await h.text(tg, "/presupuesto comida 0")).replies[0]).toBe(
      "🗑 Quitaste el presupuesto de Alimentación.",
    );
    expect((await h.text(tg, "/presupuesto borrar comida")).replies[0]).toBe(
      "No tenías presupuesto para “Alimentación”.",
    );
    expect((await h.text(tg, "/presupuesto comida")).replies[0]).toContain(
      "Ejemplo: /presupuesto comida 300",
    );
    expect((await h.text(tg, "/presupuesto comida 300 bs")).replies[0]).toContain(
      "Los presupuestos van en dólares",
    );
    expect((await h.text(tg, "/presupuesto zzzz 300")).replies[0]).toContain(
      "No conozco la categoría “zzzz”",
    );
    expect((await h.text(tg, "/presupuesto comida 3x")).replies[0]).toContain(
      "No entendí el monto",
    );
    expect((await h.text(tg, "/presupuesto comida 9999999")).replies[0]).toContain(
      "demasiado alto",
    );
  });

  it("⚙️ Más → 🎯 Presupuestos → ➕ Definir: category buttons, then the amount", async () => {
    const h = makeHarness({ now: () => now });
    const tg = await registerViaBot(h, nextTgId());
    const list = await h.callback(tg, MN.budgets);
    expect(list.replies[0]).toBe(msgBudget.empty);

    const pick = await h.callback(tg, MN.budgetAdd);
    expect(pick.replies[0]).toBe(msgBudget.pickCategory);
    expect(callbacksOf(pick.calls)).toContain("bg:c5");

    const ask = await h.callback(tg, "bg:c5");
    const edit = ask.calls.find((c) => c.method === "editMessageText");
    expect(edit?.payload.text).toBe(msgBudget.askAmount("Salud"));

    expect((await h.text(tg, "mucho")).replies[0]).toBe(msgBudget.invalidAmount);
    expect((await h.text(tg, "50 bs")).replies[0]).toContain("Los presupuestos van en dólares");
    expect((await h.text(tg, "9999999")).replies[0]).toContain("demasiado alto");
    expect((await h.text(tg, "$50")).replies[0]).toContain(
      "✅ Presupuesto de Salud: $50.00 al mes.",
    );

    // Same buttons with 0 remove it.
    await h.callback(tg, "bg:c5");
    expect((await h.text(tg, "0")).replies[0]).toBe("🗑 Quitaste el presupuesto de Salud.");

    // A code that does not exist (hidden or deleted category).
    const gone = await h.callback(tg, "bg:uc999999");
    expect(gone.calls.find((c) => c.method === "editMessageText")?.payload.text).toBe(
      msgBudget.expired,
    );
  });

  it("budgets are per user", async () => {
    const h = makeHarness({ now: () => now });
    const a = await registerViaBot(h, nextTgId());
    const b = await registerViaBot(h, nextTgId());
    await h.text(a, "/presupuesto comida 10");
    expect((await h.text(b, "/presupuesto")).replies[0]).toBe(msgBudget.empty);
    expect((await h.text(b, "/g 50 usd pan comida efectivo")).replies).toHaveLength(1);
  });

  it("/resumen and the monthly report include the month's budgets", async () => {
    const h = makeHarness({ now: () => now });
    const tg = await registerViaBot(h, nextTgId());
    expect((await h.text(tg, "/resumen")).replies[0]).not.toContain("Presupuestos");

    await h.text(tg, "/presupuesto comida 300");
    await h.text(tg, "/presupuesto salud 10");
    const empty = (await h.text(tg, "/resumen")).replies[0] ?? "";
    expect(empty).toContain("No hay gastos registrados en ese mes.");
    expect(empty).toContain("🎯 Presupuestos\n• 🟢 Alimentación  $0.00 de $300.00 (0 %)");

    await h.text(tg, "/g 250 usd mercado comida efectivo");
    await h.text(tg, "/g 12 usd farmacia salud efectivo");
    const full = (await h.text(tg, "/resumen")).replies[0] ?? "";
    expect(full).toContain(
      "🎯 Presupuestos\n" +
        "• 🔴 Salud  $12.00 de $10.00 (120 %)\n" +
        "• 🟡 Alimentación  $250.00 de $300.00 (83 %)",
    );
    // Previous month: same budgets, nothing spent.
    expect((await h.text(tg, "/resumen anterior")).replies[0]).toContain(
      "• 🟢 Salud  $0.00 de $10.00 (0 %)",
    );
  });
});
