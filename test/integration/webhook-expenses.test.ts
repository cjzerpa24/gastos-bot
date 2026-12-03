import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { makeHarness, registerViaBot } from "../bot-harness";
import { nextTgId } from "../helpers";

// 2026-12-02 11:00 in Caracas
const fixedNow = () => new Date("2026-12-02T15:00:00Z");

async function loggedIn() {
  const h = makeHarness({ now: fixedNow });
  const tg = await registerViaBot(h, nextTgId());
  return { h, tg };
}

describe("/g", () => {
  it("registers a USD expense without a rate", async () => {
    const { h, tg } = await loggedIn();
    const r = await h.text(tg, "/g 25 usd almuerzo #comida @efectivo");
    expect(r.replies[0]).toMatch(/^✅ Gasto #\d+ registrado/);
    expect(r.replies[0]).toContain("📅 02/12/2026 · Alimentación · Efectivo USD · Pagado");
    expect(r.replies[0]).toContain("💸 $25.00 (sin tasa)");
    expect(r.replies[0]).toContain("📝 almuerzo");
  });

  it("asks for a rate for VES and converts once it exists", async () => {
    const { h, tg } = await loggedIn();
    expect((await h.text(tg, "/g 12.000 bs mercado #mercado @pm")).replies[0]).toBe(
      "❌ No tengo tasa para 02/12. Envía /tasa 305,50 o agrega t=… al gasto.",
    );
    expect((await h.text(tg, "/tasa 305")).replies[0]).toBe(
      "✅ Tasa del 02/12/2026: 305,00 Bs/USD",
    );
    const r = await h.text(tg, "/g 12.000 bs mercado #mercado @pm");
    expect(r.replies[0]).toContain("💸 Bs. 12.000,00 → $39.34 (tasa 305,00)");
    expect(r.replies[0]).toContain("Pago Móvil");
  });

  it("warns when it used a rate from a previous day", async () => {
    const { h, tg } = await loggedIn();
    await h.text(tg, "/tasa 300,5 d=30/11");
    const r = await h.text(tg, "/g 25 usd cena #comida @zelle // con amigos");
    expect(r.replies[0]).toContain("$25.00 → Bs. 7.512,50 (tasa 300,50)");
    expect(r.replies[0]).toContain("🗒 con amigos");
    expect(r.replies[0]).toContain("ℹ️ Usé la tasa del 30/11.");
  });

  it("explains parse errors in Spanish with an example", async () => {
    const { h, tg } = await loggedIn();
    expect((await h.text(tg, "/g")).replies[0]).toContain("Empieza con el monto");
    expect((await h.text(tg, "/g 25 eur almuerzo #comida @cash")).replies[0]).toContain(
      "Indica la moneda",
    );
    expect((await h.text(tg, "/g 25,555 usd x #comida @cash")).replies[0]).toContain(
      "máximo 2 decimales",
    );
  });
});

describe("/tasa", () => {
  it("shows, saves and validates the rate", async () => {
    const { h, tg } = await loggedIn();
    expect((await h.text(tg, "/tasa")).replies[0]).toContain("Aún no cargaste ninguna tasa");
    await h.text(tg, "/tasa 305,50");
    expect((await h.text(tg, "/tasa")).replies[0]).toContain(
      "Tasa vigente (de hoy): 305,50 Bs/USD",
    );
    expect((await h.text(tg, "/tasa 0")).replies[0]).toContain("mayor que 0");
    expect((await h.text(tg, "/tasa abc")).replies[0]).toContain("No entendí");
    expect((await h.text(tg, "/tasa 300 d=99/99")).replies[0]).toContain("Fecha inválida");
    expect((await h.text(tg, "/tasa 300 301")).replies[0]).toContain("Uso: /tasa");
    await h.text(tg, "/tasa 299 d=ayer");
    expect((await h.text(tg, "/tasa d=ayer")).replies[0]).toContain("(del 01/12/2026): 299,00");
  });
});

describe("per-user expense numbers", () => {
  it("each user sees their own #1, #2…", async () => {
    const { h, tg } = await loggedIn();
    const other = nextTgId();
    await registerViaBot(h, other);
    expect((await h.text(tg, "/g 1 usd a #comida @pm")).replies[0]).toMatch(/^✅ Gasto #1 /);
    expect((await h.text(other, "/g 1 usd b #comida @pm")).replies[0]).toMatch(/^✅ Gasto #1 /);
    expect((await h.text(tg, "/g 2 usd c #comida @pm")).replies[0]).toMatch(/^✅ Gasto #2 /);
    expect((await h.text(tg, "/ultimos")).replies[0]).toContain("#2 · ");
    expect((await h.text(other, "/estado 1 pendiente")).replies[0]).toContain(
      "✅ Gasto #1 ahora está Pendiente",
    );
    expect((await h.text(other, "/estado 2 pendiente")).replies[0]).toContain(
      "No encontré el gasto #2",
    );
  });
});

describe("category and method as plain words", () => {
  it("registers a free-text expense without # or @", async () => {
    const { h, tg } = await loggedIn();
    const r = await h.text(tg, "42.50 usd fibex internet pm");
    expect(r.replies[0]).toContain("✅ Gasto #1 registrado");
    expect(r.replies[0]).toContain("Servicios (luz, agua, internet) · Pago Móvil · Pagado");
    expect(r.replies[0]).toContain("📝 fibex");
  });

  it("asks only for what it could not recognize", async () => {
    const { h, tg } = await loggedIn();
    const r = await h.text(tg, "/g 15 usd almuerzo zelle");
    expect(r.replies[0]).toContain("¿Qué categoría?");
    expect(r.replies.join("\n")).not.toContain("¿Con qué pagaste?");
  });
});

describe("/tasa backfill", () => {
  it("fills earlier rate-less expenses of that date and says how many", async () => {
    const { h, tg } = await loggedIn();
    const g = await h.text(tg, "/g 42.50 usd fibex #internet @pm d=ayer");
    expect(g.replies[0]).toContain("$42.50 (sin tasa)");
    const r = await h.text(tg, "/tasa 934,30 d=ayer");
    expect(r.replies[0]).toBe(
      "✅ Tasa del 01/12/2026: 934,30 Bs/USD\n🔄 Completé 1 gasto de ese día que no tenía tasa.",
    );
    expect((await h.text(tg, "/ultimos")).replies[0]).toContain("$42.50");
    expect((await h.text(tg, "/tasa 934,30 d=ayer")).replies[0]).toBe(
      "✅ Tasa del 01/12/2026: 934,30 Bs/USD",
    );
  });
});

describe("/resumen", () => {
  it("summarizes the current month", async () => {
    const { h, tg } = await loggedIn();
    await h.text(tg, "/tasa 305");
    await h.text(tg, "/g 12.000 bs mercado #mercado @pm");
    await h.text(tg, "/g 10 usd taxi #taxi @zelle !pendiente");
    await h.text(tg, "/g 99 usd error #otros @zelle !anulado");
    await h.text(tg, "/g 100 usd laptop #tech @zelle d=15/11");
    const r = await h.text(tg, "/resumen");
    const text = r.replies[0] ?? "";
    expect(text).toContain("📊 Resumen de diciembre 2026");
    expect(text).toContain("Total: $49.34 · Bs. 15.050,00 (2 gastos)");
    expect(text).toContain("vs. noviembre: -51 %");
    expect(text).toContain("• Alimentación  $39.34  80 %");
    expect(text).toContain("⏳ Pendientes/parciales: 1 · $10.00");
    expect(text).toContain("(Anulados excluidos.)");

    const nov = (await h.text(tg, "/resumen anterior")).replies[0] ?? "";
    expect(nov).toContain("noviembre 2026");
    expect(nov).toContain("1 gasto en USD sin tasa no suma al total en Bs.");
    expect((await h.text(tg, "/resumen 2026-01")).replies[0]).toContain("No hay gastos");
    expect((await h.text(tg, "/resumen 13")).replies[0]).toContain("Mes inválido");
  });
});

describe("isolation between users (2.10)", () => {
  it("user B never sees or changes user A's expenses or rates", async () => {
    const h = makeHarness({ now: fixedNow });
    const a = await registerViaBot(h, nextTgId());
    const b = await registerViaBot(h, nextTgId());
    await h.text(a, "/tasa 305");
    const created = await h.text(a, "/g 50 usd secreto #otros @zelle");
    const id = Number(/#(\d+)/.exec(created.replies[0] ?? "")?.[1]);
    expect(id).toBeGreaterThan(0);

    expect((await h.text(b, "/tasa")).replies[0]).toContain("Aún no cargaste");
    expect((await h.text(b, "/resumen")).replies[0]).toContain("No hay gastos");
    expect((await h.text(b, "/g 1.000 bs pan #comida @pm")).replies[0]).toContain("No tengo tasa");

    const rowsB = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM expenses e JOIN users u ON u.id = e.user_id WHERE u.telegram_user_id = ?1",
    )
      .bind(b)
      .first<{ n: number }>();
    expect(rowsB?.n).toBe(0);
    expect((await h.text(a, "/resumen")).replies[0]).toContain("$50.00");
  });
});
