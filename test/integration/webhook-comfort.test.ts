import { describe, expect, it } from "vitest";
import { makeHarness, registerViaBot, type ApiCall } from "../bot-harness";
import { nextTgId } from "../helpers";

const t0 = new Date("2026-12-02T15:00:00Z");

async function setup() {
  let now = t0;
  const h = makeHarness({ now: () => now });
  const tg = await registerViaBot(h, nextTgId());
  return {
    h,
    tg,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

/** callback_data values of the inline keyboard in a sendMessage/editMessageText call. */
function buttons(call: ApiCall | undefined): string[] {
  const markup = call?.payload.reply_markup as
    { inline_keyboard?: { callback_data: string }[][] } | undefined;
  return (markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data);
}
const lastSend = (calls: ApiCall[]) =>
  [...calls].reverse().find((c) => c.method === "sendMessage" || c.method === "editMessageText");
const expenseId = (text: string | undefined) => Number(/#(\d+)/.exec(text ?? "")?.[1]);

describe("3.1 drafts with inline keyboards", () => {
  it("asks for the category and the method with buttons, then registers", async () => {
    const { h, tg } = await setup();
    const r = await h.text(tg, "/g 25 usd almuerzo");
    expect(r.replies[0]).toBe("🧾 $25.00 · almuerzo · 02/12/2026\n¿Qué categoría?");
    const cats = buttons(lastSend(r.calls));
    expect(cats).toContain("dc:c3");
    expect(cats).toContain("dx");
    expect(cats.every((d) => new TextEncoder().encode(d).length < 64)).toBe(true);

    const c = await h.callback(tg, "dc:c3");
    expect(c.replies[0]).toContain("Alimentación\n¿Con qué pagaste?");
    expect(buttons(lastSend(c.calls))).toContain("dm:m7");

    const m = await h.callback(tg, "dm:m7");
    expect(m.replies[0]).toMatch(/^✅ Gasto #\d+ registrado/);
    expect(m.replies[0]).toContain("Alimentación · Zelle · Pagado");
    expect(buttons(lastSend(m.calls))).toEqual([
      `u:${expenseId(m.replies[0])}`,
      `p:${expenseId(m.replies[0])}`,
    ]);
  });

  it("asks only for what is missing and accepts a typed answer", async () => {
    const { h, tg } = await setup();
    const r = await h.text(tg, "/g 25 usd almuerzo #comida");
    expect(r.replies[0]).toContain("¿Con qué pagaste?");
    expect((await h.text(tg, "xyz")).replies[0]).toContain("Elige una opción con los botones");
    expect((await h.text(tg, "@zelle")).replies[0]).toMatch(/^✅ Gasto #\d+ registrado/);
  });

  it("can show all options, be discarded, and reports an expired draft", async () => {
    const { h, tg } = await setup();
    await h.text(tg, "/g 25 usd almuerzo #comdia @cash");
    const all = await h.callback(tg, "dca");
    expect(all.calls.some((c) => c.method === "editMessageReplyMarkup")).toBe(true);
    expect((await h.callback(tg, "dx")).replies).toEqual(["❌ Gasto descartado."]);
    const stale = await h.callback(tg, "dc:c3");
    expect(stale.calls[0]?.payload.text).toContain("ya no existe");
  });

  it("a new expense typed during a draft replaces it", async () => {
    const { h, tg } = await setup();
    await h.text(tg, "/g 25 usd almuerzo");
    expect((await h.text(tg, "10 usd taxi #taxi @cash")).replies[0]).toMatch(/^✅ Gasto/);
  });

  it("fails fast when a VES expense has no rate", async () => {
    const { h, tg } = await setup();
    expect((await h.text(tg, "/g 1000 bs pan")).replies[0]).toContain("No tengo tasa");
  });
});

describe("3.2 undo and pending buttons", () => {
  it("marks as pending and undoes within 10 minutes", async () => {
    const { h, tg } = await setup();
    const r = await h.text(tg, "/g 25 usd almuerzo #comida @cash");
    const id = expenseId(r.replies[0]);
    const p = await h.callback(tg, `p:${id}`);
    expect(p.replies[0]).toContain("· Pendiente");
    expect(buttons(lastSend(p.calls))).toEqual([`u:${id}`]);
    expect((await h.callback(tg, `u:${id}`)).replies).toEqual([`↩️ Gasto #${id} deshecho.`]);
    expect((await h.text(tg, "/ultimos")).replies[0]).toContain("Aún no tienes gastos");
  });

  it("refuses undo after 10 minutes", async () => {
    const { h, tg, advance } = await setup();
    const id = expenseId((await h.text(tg, "/g 25 usd almuerzo #comida @cash")).replies[0]);
    advance(11 * 60_000);
    const u = await h.callback(tg, `u:${id}`);
    expect(u.calls[0]?.payload.text).toBe(`Pasaron más de 10 minutos. Usa /borrar ${id}.`);
  });

  it("another user cannot undo or change my expense", async () => {
    const { h, tg } = await setup();
    const other = await registerViaBot(h, nextTgId());
    const id = expenseId((await h.text(tg, "/g 25 usd almuerzo #comida @cash")).replies[0]);
    expect((await h.callback(other, `u:${id}`)).calls[0]?.payload.text).toContain("No encontré");
    expect((await h.callback(other, `p:${id}`)).calls[0]?.payload.text).toContain("No encontré");
    expect((await h.text(other, `/borrar ${id}`)).replies[0]).toBe(`No encontré el gasto #${id}.`);
    expect((await h.text(other, `/estado ${id} anulado`)).replies[0]).toBe(
      `No encontré el gasto #${id}.`,
    );
    expect((await h.callback(other, `del:${id}`)).replies[0]).toBe(`No encontré el gasto #${id}.`);
    expect((await h.text(tg, "/ultimos")).replies[0]).toContain(`#${id}`);
  });
});

describe("3.3 /ultimos, /borrar, /estado", () => {
  it("lists, changes status and deletes with confirmation", async () => {
    const { h, tg } = await setup();
    await h.text(tg, "/g 25 usd almuerzo #comida @cash");
    const id = expenseId((await h.text(tg, "/g 10 usd taxi #taxi @cash")).replies[0]);
    const list = (await h.text(tg, "/ultimos")).replies[0] ?? "";
    expect(list).toContain("🧾 Últimos 2 gastos");
    expect(list.indexOf("taxi")).toBeLessThan(list.indexOf("almuerzo"));
    expect((await h.text(tg, "/ultimos 1")).replies[0]).toContain("Últimos 1 gastos");
    expect((await h.text(tg, "/ultimos 50")).replies[0]).toContain("máximo 20");

    expect((await h.text(tg, `/estado ${id} parcial`)).replies[0]).toContain("ahora está Parcial");
    expect((await h.text(tg, `/estado ${id} raro`)).replies[0]).toContain("Uso: /estado");
    expect((await h.text(tg, "/estado")).replies[0]).toContain("Uso: /estado");

    expect((await h.text(tg, "/borrar")).replies[0]).toContain("Uso: /borrar");
    expect((await h.text(tg, "/borrar 999999")).replies[0]).toBe("No encontré el gasto #999999.");
    const ask = await h.text(tg, `/borrar ${id}`);
    expect(buttons(lastSend(ask.calls))).toEqual([`del:${id}`, "delno"]);
    expect((await h.callback(tg, "delno")).replies).toEqual(["Listo, no borré nada."]);
    expect((await h.callback(tg, `del:${id}`)).replies).toEqual([`🗑 Gasto #${id} borrado.`]);
  });
});

describe("3.4 plain messages starting with a number", () => {
  it("are treated as /g", async () => {
    const { h, tg } = await setup();
    expect((await h.text(tg, "25 usd almuerzo #comida @cash")).replies[0]).toMatch(/^✅ Gasto/);
    expect((await h.text(tg, "$12 cafe #comida @cash")).replies[0]).toMatch(/^✅ Gasto/);
    expect((await h.text(tg, "hola")).replies[0]).toContain("No entendí");
  });
});

describe("3.5 did you mean", () => {
  it("suggests close categories and methods with buttons", async () => {
    const { h, tg } = await setup();
    const r = await h.text(tg, "/g 25 usd almuerzo #comdia @zele");
    expect(r.replies[0]).toContain("No conozco “comdia”. ¿Quisiste decir…?");
    expect(buttons(lastSend(r.calls))).toEqual(["dc:c3", "dca", "dx"]);
    const c = await h.callback(tg, "dc:c3");
    expect(c.replies[0]).toContain("No conozco “zele”. ¿Quisiste decir…?");
    expect(buttons(lastSend(c.calls))).toEqual(["dm:m7", "dma", "dx"]);
  });

  it("lists candidates for an ambiguous prefix and the full list for unknown values", async () => {
    const { h, tg } = await setup();
    const amb = await h.text(tg, "/g 25 usd algo #t @cash");
    expect(amb.replies[0]).toContain("“t” puede ser varias opciones");
    await h.text(tg, "/cancelar");
    const unk = await h.text(tg, "/g 25 usd algo #qqqqq @cash");
    expect(unk.replies[0]).toContain("No conozco “qqqqq”. ¿Qué categoría?");
    expect(buttons(lastSend(unk.calls))).toHaveLength(15);
  });
});
