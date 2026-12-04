import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createRecurring, type RecurringInput } from "../../src/app/recurring/recurring";
import { MN } from "../../src/bot/menu";
import { msgWizard } from "../../src/bot/recurring-format";
import { buildDeps } from "../../src/infra/d1/deps";
import { makeHarness, registerViaBot, type ApiCall } from "../bot-harness";
import { nextTgId } from "../helpers";

// 15 Dec 2026, 15:00 Caracas (a Tuesday).
const now = new Date("2026-12-15T19:00:00Z");
const deps = buildDeps(env, () => now);

const buttonsOf = (calls: ApiCall[]) =>
  calls
    .filter((c) => c.method === "sendMessage" || c.method === "editMessageText")
    .flatMap(
      (c) =>
        (
          c.payload.reply_markup as { inline_keyboard?: { callback_data?: string }[][] } | undefined
        )?.inline_keyboard
          ?.flat()
          .map((b) => b.callback_data ?? "") ?? [],
    );

const answersOf = (calls: ApiCall[]) =>
  calls.filter((c) => c.method === "answerCallbackQuery").map((c) => c.payload.text);

async function countExpenses(userId: number) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM expenses WHERE user_id = ?1")
    .bind(userId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

async function setup() {
  const h = makeHarness({ now: () => now });
  const tg = await registerViaBot(h, nextTgId());
  const user = await deps.users.findByTelegramId(tg);
  if (!user) throw new Error("no user");
  return { h, tg, userId: user.id };
}

const internet_: RecurringInput = {
  description: "Internet",
  category: "Servicios (luz, agua, internet)",
  paymentMethod: "Zelle",
  currency: "USD",
  amountCents: 2000,
  frequency: "monthly",
  dayOfMonth: 15,
  secondDayOfMonth: null,
  weekday: null,
  monthOfYear: null,
  mode: "confirm",
  remindDaysBefore: 0,
  startDate: "2026-12-01",
  endDate: null,
};

/** A template with a pending occurrence due today. Returns both ids. */
async function withOccurrence(userId: number, over: Partial<RecurringInput> = {}) {
  const r = await createRecurring(deps, userId, { ...internet_, ...over });
  if (!r.ok) throw new Error(r.error);
  const t = r.value.recurring;
  await deps.recurring.insertOccurrences([{ recurringId: t.id, userId, dueDate: "2026-12-15" }]);
  const occ = (await deps.recurring.pendingOccurrences(userId, "2026-12-31")).find(
    (o) => o.recurringId === t.id,
  );
  if (!occ) throw new Error("no occurrence");
  return { templateId: t.id, occId: occ.id };
}

describe("/recurrente and /recurrentes", () => {
  it("saves a one-line recurring expense and explains mistakes", async () => {
    const { h, tg, userId } = await setup();
    const r = await h.text(tg, "/recurrente 20 usd internet zelle mensual dia=5 aviso=1");
    expect(r.replies[0]).toBe(
      "✅ Recurrente guardado.\n\n" +
        "🔁 internet · $20.00\n" +
        "Servicios (luz, agua, internet) · Zelle\n" +
        "📆 mensual, día 5 · te pido confirmación · aviso 1 día antes\n" +
        "desde el 15/12/2026\n" +
        "Próximo: 05/01/2027",
    );
    const [t] = await deps.recurring.list(userId);
    expect(buttonsOf(r.calls)).toEqual([`rz:${t?.id}`, `re:${t?.id}`, `rk:${t?.id}`]);

    expect((await h.text(tg, "/recurrente 20 usd internet zelle")).replies[0]).toBe(
      "❌ Indica la frecuencia: mensual, quincenal, semanal o anual. Ejemplo: /recurrente 20 usd internet zelle mensual dia=5",
    );
    expect((await h.text(tg, "/recurrente 20 usd internet zelle mensual dia=40")).replies[0]).toBe(
      "❌ Día inválido. Usa dia=5 (1 a 31) o dia=ultimo.",
    );
    expect((await h.text(tg, "/recurrente variable bs luz pm mensual auto")).replies[0]).toContain(
      "no puede registrarse solo",
    );
  });

  it("warns when the template takes most of the category's budget (9.2.11)", async () => {
    const { h, tg } = await setup();
    await h.text(tg, "/presupuesto servicios 30");
    const r = await h.text(tg, "/recurrente 15 usd agua servicios zelle quincenal");
    expect(r.replies[1]).toBe(
      "🎯 Ojo: este recurrente suma ≈$30.00 al mes, más del 80 % de tu presupuesto de Servicios (luz, agua, internet) ($30.00).",
    );
  });

  it("the wizard asks step by step and saves", async () => {
    const { h, tg, userId } = await setup();
    expect((await h.text(tg, "/recurrente")).replies).toEqual([msgWizard.askDescription]);
    expect((await h.text(tg, "Netflix")).replies[0]).toContain("🔁 Netflix. ¿Cuánto es?");
    const amount = await h.text(tg, "15");
    expect(amount.replies).toEqual([msgWizard.askCurrency]);
    expect((await h.callback(tg, "rw:cur:USD")).replies).toEqual([msgWizard.askCategory]);
    expect((await h.text(tg, "entretenimiento")).replies).toEqual([msgWizard.askMethod]);
    expect((await h.callback(tg, "rw:m:m6")).replies).toEqual([msgWizard.askFrequency]);
    const day = await h.callback(tg, "rw:f:monthly");
    expect(day.replies).toEqual([msgWizard.askDay.monthly]);
    expect((await h.text(tg, "32")).replies[0]).toBe(msgWizard.invalidDay);
    expect((await h.text(tg, "último")).replies).toEqual([msgWizard.askMode]);
    expect((await h.callback(tg, "rw:o:auto")).replies).toEqual([msgWizard.askRemind]);
    const confirm = await h.callback(tg, "rw:r:1");
    expect(confirm.replies[0]).toBe(
      "🔁 Netflix · $15.00\nEntretenimiento · Tarjeta de crédito\n" +
        "📆 mensual, día último · se registra solo · aviso 1 día antes\ndesde el 15/12/2026\n\n¿Lo guardo?",
    );
    const saved = await h.callback(tg, "rw:ok");
    expect(saved.replies.at(-1)).toContain("✅ Recurrente guardado.");
    expect(saved.replies.at(-1)).toContain("Próximo: 31/12/2026");
    expect(await deps.recurring.list(userId)).toMatchObject([
      {
        description: "Netflix",
        amountCents: 1500,
        dayOfMonth: 0,
        mode: "auto",
        remindDaysBefore: 1,
      },
    ]);
    // The wizard is over: its buttons no longer work.
    expect(answersOf((await h.callback(tg, "rw:ok")).calls)).toEqual([msgWizard.expired]);
  });

  it("a variable amount skips the mode question; cancel saves nothing", async () => {
    const { h, tg, userId } = await setup();
    await h.text(tg, "/recurrente");
    await h.text(tg, "Luz");
    await h.callback(tg, "rw:v:VES");
    await h.callback(tg, "rw:c:c2");
    await h.callback(tg, "rw:m:m3");
    await h.callback(tg, "rw:f:semimonthly");
    expect((await h.callback(tg, "rw:d:15,ultimo")).replies).toEqual([msgWizard.askRemind]);
    const confirm = await h.callback(tg, "rw:r:0");
    expect(confirm.replies[0]).toContain("🔁 Luz · monto variable");
    expect(confirm.replies[0]).toContain("quincenal, días 15 y último · te pido confirmación");
    expect((await h.callback(tg, "rw:x")).replies).toEqual([msgWizard.cancelled]);
    expect(await deps.recurring.list(userId)).toEqual([]);
  });

  it("lists, pauses, resumes, edits and deletes", async () => {
    const { h, tg, userId } = await setup();
    expect((await h.text(tg, "/recurrentes")).replies[0]).toContain(
      "Aún no tienes gastos recurrentes",
    );
    await h.text(tg, "/recurrente 20 usd internet zelle mensual dia=5");
    const [t] = await deps.recurring.list(userId);
    const id = String(t?.id);

    const list = await h.text(tg, "/recurrentes");
    expect(list.replies[0]).toBe(
      "🔁 Tus gastos recurrentes\n1. internet · $20.00 · mensual, día 5 · próximo 05/01\n\n" +
        "Toca uno para pausarlo, editarlo o eliminarlo.",
    );
    expect(buttonsOf(list.calls)).toEqual([`rv:${id}`, "rw:new", "rl"]);
    expect(buttonsOf((await h.callback(tg, `rv:${id}`)).calls)).toEqual([
      `rz:${id}`,
      `re:${id}`,
      `rk:${id}`,
    ]);

    const paused = await h.callback(tg, `rz:${id}`);
    expect(paused.replies[0]).toMatch(/^⏸️ Pausado\. No te aviso hasta que lo reanudes\./);
    expect(paused.replies[0]).toContain("\n⏸️ Pausado");
    expect(buttonsOf(paused.calls)[0]).toBe(`rr:${id}`);
    expect((await h.callback(tg, `rr:${id}`)).replies[0]).toContain("Próximo: 05/01/2027");

    const edit = await h.callback(tg, `re:${id}`);
    expect(edit.replies).toEqual([
      msgWizard.editPrompt,
      "20.00 usd internet #servicios @zelle mensual dia=5 desde=15/12/2026",
    ]);
    const updated = await h.text(
      tg,
      "25 usd Internet fibra #servicios @zelle mensual dia=10 desde=15/12/2026",
    );
    expect(updated.replies[0]).toContain(
      "✅ Recurrente actualizado.\n\n🔁 Internet fibra · $25.00",
    );
    expect(await deps.recurring.get(userId, Number(id))).toMatchObject({
      amountCents: 2500,
      dayOfMonth: 10,
    });
    // With the command in front it edits too, instead of creating another one.
    await h.callback(tg, `re:${id}`);
    await h.text(tg, "/recurrente 25 usd Internet fibra #servicios @zelle mensual dia=12");
    expect(await deps.recurring.list(userId)).toMatchObject([{ dayOfMonth: 12 }]);

    expect((await h.callback(tg, `rk:${id}`)).replies).toEqual([
      "¿Eliminar «Internet fibra»? Los gastos ya registrados se conservan.",
    ]);
    expect((await h.callback(tg, "rn")).replies).toEqual(["Listo, no eliminé nada."]);
    expect((await h.callback(tg, `ry:${id}`)).replies).toEqual([
      "🗑️ Eliminaste «Internet fibra». Los gastos ya registrados se conservan.",
    ]);
    expect(await deps.recurring.list(userId)).toEqual([]);
  });

  it("⚙️ Más has a 🔁 Recurrentes entry", async () => {
    const { h, tg } = await setup();
    const more = await h.text(tg, "⚙️ Más");
    expect(buttonsOf(more.calls)).toContain(MN.recurring);
    expect((await h.callback(tg, MN.recurring)).replies[0]).toContain(
      "Aún no tienes gastos recurrentes",
    );
  });
});

describe("occurrence buttons", () => {
  it("✅ Pagado registers the expense once", async () => {
    const { h, tg, userId } = await setup();
    const { occId } = await withOccurrence(userId);
    const paid = await h.callback(tg, `rp:${occId}`);
    expect(paid.replies[0]).toMatch(/^🔁 Internet: pagado\n✅ Gasto #1 registrado/);
    expect(buttonsOf(paid.calls)).toEqual(["u:1"]);
    expect((await h.callback(tg, `rp:${occId}`)).replies).toEqual(["Ese pago ya estaba resuelto."]);
    expect(await countExpenses(userId)).toBe(1);
  });

  it("✏️ Otro monto and 📅 Otra fecha ask, then pay", async () => {
    const { h, tg, userId } = await setup();
    const a = await withOccurrence(userId);
    expect((await h.callback(tg, `ra:${a.occId}`)).replies[0]).toBe(
      "✏️ ¿Cuánto pagaste por «Internet»? Escribe el monto en dólares, por ejemplo: 25,50",
    );
    expect((await h.text(tg, "veinte")).replies[0]).toContain("No entendí el monto");
    expect((await h.text(tg, "22,50")).replies[0]).toContain("💸 $22.50");

    const b = await withOccurrence(userId, { description: "Gimnasio" });
    await h.callback(tg, `rf:${b.occId}`);
    expect((await h.text(tg, "31/12/2026")).replies[0]).toContain("No entendí la fecha");
    expect((await h.text(tg, "ayer")).replies[0]).toContain("📅 14/12/2026");
  });

  it("a variable amount asks the amount; ⏭️ Omitir resolves without an expense", async () => {
    const { h, tg, userId } = await setup();
    const v = await withOccurrence(userId, { description: "Luz", amountCents: null });
    expect((await h.callback(tg, `rp:${v.occId}`)).replies).toEqual([
      "Este recurrente tiene monto variable: toca ✏️ Indicar monto.",
    ]);
    const s = await withOccurrence(userId, { description: "Netflix" });
    expect((await h.callback(tg, `rs:${s.occId}`)).replies).toEqual([
      "⏭️ Omitido: Netflix del 15/12/2026. No se registró ningún gasto.",
    ]);
    expect(await countExpenses(userId)).toBe(0);
  });

  it("asks for a category that left the catalog with the draft buttons", async () => {
    const { h, tg, userId } = await setup();
    const { occId } = await withOccurrence(userId);
    await deps.catalog.setHidden(userId, "c2", true);
    const ask = await h.callback(tg, `rp:${occId}`);
    expect(ask.replies[0]).toContain("La categoría de este recurrente ya no está en tu lista.");
    expect(buttonsOf(ask.calls)).toContain("dc:c14");
    const done = await h.callback(tg, "dc:c14");
    expect(done.replies[0]).toMatch(/^🔁 Internet: pagado\n✅ Gasto #1 registrado/);
    expect(await deps.recurring.getOccurrence(userId, occId)).toMatchObject({
      status: "paid",
      expenseId: expect.any(Number) as number,
    });
  });

  it("📋 Por pagar lists pending occurrences; another user's ids do nothing", async () => {
    const { h, tg, userId } = await setup();
    const { occId } = await withOccurrence(userId);
    const list = await h.callback(tg, "rl");
    expect(list.replies).toEqual(["🔁 Internet · $20.00 · vence hoy"]);
    expect(buttonsOf(list.calls)).toEqual([
      `rp:${occId}`,
      `ra:${occId}`,
      `rf:${occId}`,
      `rs:${occId}`,
    ]);

    const other = await setup();
    expect((await other.h.callback(other.tg, `rp:${occId}`)).replies).toEqual([
      "Ese pago ya no existe.",
    ]);
    expect(await deps.recurring.getOccurrence(userId, occId)).toMatchObject({ status: "pending" });
    expect((await other.h.callback(other.tg, "rl")).replies).toEqual([
      "✅ No tienes pagos recurrentes pendientes.",
    ]);
  });

  it("/resumen shows the month's recurring expenses and the projection (9.2.7)", async () => {
    const { h, tg, userId } = await setup();
    const internet = await withOccurrence(userId);
    const gym = await withOccurrence(userId, { description: "Gym", amountCents: 3000 });
    const netflix = await createRecurring(deps, userId, {
      ...internet_,
      description: "Netflix",
      amountCents: 1500,
      dayOfMonth: 20,
    });
    expect(netflix.ok).toBe(true);
    await h.callback(tg, `rp:${internet.occId}`);
    await h.callback(tg, `rs:${gym.occId}`);
    await h.text(tg, "/g 100 usd mercado comida efectivo");
    const text = (await h.text(tg, "/resumen")).replies[0] ?? "";
    expect(text).toContain(
      "\n\n🔁 Recurrentes del mes: 3 · $35.00 — 1 pagado · 1 pendiente · 1 omitido\n" +
        "📈 Gastado $120.00 + por pagar $15.00 = proyectado $135.00",
    );
    // A past month has no projection.
    expect((await h.text(tg, "/resumen anterior")).replies[0]).not.toContain("📈");
  });
});
