import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { makeHarness, registerViaBot, type ApiCall } from "../bot-harness";
import { nextTgId } from "../helpers";
import { initDataFor } from "../miniapp-helpers";

const now = new Date("2026-12-02T15:00:00Z");

async function loggedIn() {
  const h = makeHarness({ now: () => now });
  const tg = await registerViaBot(h, nextTgId());
  return { h, tg };
}

function buttons(calls: ApiCall[]): string[] {
  const call = [...calls]
    .reverse()
    .find((c) => c.method === "sendMessage" || c.method === "editMessageText");
  const markup = call?.payload.reply_markup as
    { inline_keyboard?: { callback_data: string }[][] } | undefined;
  return (markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data);
}

describe("/categorias and /metodos", () => {
  it("list the items with their shortcuts and how to change them", async () => {
    const { h, tg } = await loggedIn();
    const c = (await h.text(tg, "/categorias")).replies[0] ?? "";
    expect(c).toContain("🗂 Tus categorías");
    expect(c).toContain("• Alimentación: alimentacion, comida, mercado, super");
    expect(c).toContain("/categorias agregar Mascotas");
    const m = (await h.text(tg, "/metodos")).replies[0] ?? "";
    expect(m).toContain("💳 Tus métodos de pago");
    expect(m).toContain("• Pago Móvil: pm, pagomovil");
    expect(m).toContain("• efectivo (USD o Bs. según la moneda)");
    expect(m).toContain("/metodos agregar Zelle Personal");
  });

  it("adds own items that work in /g, per user", async () => {
    const { h, tg } = await loggedIn();
    expect((await h.text(tg, "/categorias agregar Mascotas")).replies[0]).toBe(
      "✅ Agregué la categoría “Mascotas”. Ejemplo: /g 10 usd compra mascotas pm",
    );
    expect((await h.text(tg, "/metodos add Kontigo")).replies[0]).toBe(
      "✅ Agregué el método “Kontigo”. Ejemplo: /g 10 usd compra comida kontigo",
    );
    expect((await h.text(tg, "/categorias")).replies[0]).toContain("• Mascotas: mascotas ⭐");
    const g = await h.text(tg, "/g 10 usd croquetas #mascotas @kontigo");
    expect(g.replies[0]).toContain("Mascotas · Kontigo · Pagado");
    const plain = await h.text(tg, "/g 12 usd arena mascotas kontigo");
    expect(plain.replies[0]).toContain("Mascotas · Kontigo · Pagado");
    expect(plain.replies[0]).toContain("📝 arena");

    const other = nextTgId();
    await registerViaBot(h, other);
    expect((await h.text(other, "/categorias")).replies[0]).not.toContain("• Mascotas");
    expect((await h.text(other, "/g 10 usd croquetas #mascotas @pm")).replies[0]).toContain(
      "No conozco “mascotas”",
    );
  });

  it("explains invalid additions", async () => {
    const { h, tg } = await loggedIn();
    expect((await h.text(tg, "/categorias agregar")).replies[0]).toContain(
      "Ejemplo: /categorias agregar Mascotas",
    );
    expect((await h.text(tg, "/categorias agregar x")).replies[0]).toContain(
      "entre 2 y 40 caracteres",
    );
    expect((await h.text(tg, "/categorias agregar <perros>")).replies[0]).toContain(
      "Usa solo letras",
    );
    expect((await h.text(tg, "/categorias agregar comida")).replies[0]).toBe(
      "❌ Ya existe la categoría “Alimentación”. Ejemplo: /g 10 usd compra alimentacion pm",
    );
    await h.text(tg, "/categorias ocultar viajes");
    expect((await h.text(tg, "/categorias agregar Viajes")).replies[0]).toBe(
      "❌ “Viajes” está oculta. Vuelve a mostrarla con /categorias mostrar Viajes",
    );
    expect((await h.text(tg, "/categorias renombrar a b")).replies[0]).toContain(
      "/categorias agregar",
    );
  });

  it("hides and shows base items", async () => {
    const { h, tg } = await loggedIn();
    expect((await h.text(tg, "/categorias ocultar viajes")).replies[0]).toBe(
      "🙈 Oculté “Viajes”: ya no aparece en los botones ni se acepta en /g.\nPara volver a usarla: /categorias mostrar Viajes",
    );
    expect((await h.text(tg, "/categorias")).replies[0]).toContain("🙈 Ocultas: Viajes");
    const g = await h.text(tg, "/g 100 usd hotel #viajes @pm");
    expect(g.replies[0]).toContain("No conozco “viajes”");
    expect(buttons(g.calls)).not.toContain("dc:c10");

    expect((await h.text(tg, "/categorias mostrar viajes")).replies[0]).toBe(
      "👀 “Viajes” vuelve a estar disponible.",
    );
    expect((await h.text(tg, "/categorias mostrar viajes")).replies[0]).toBe(
      "“Viajes” ya está visible.",
    );
    expect((await h.text(tg, "/metodos ocultar wire")).replies[0]).toContain(
      "🙈 Oculté “Transferencia internacional”",
    );
  });

  it("deletes only own items and explains the alternatives", async () => {
    const { h, tg } = await loggedIn();
    await h.text(tg, "/categorias agregar Mascotas");
    expect((await h.text(tg, "/categorias ocultar mascotas")).replies[0]).toBe(
      "“Mascotas” es tuya: para quitarla usa /categorias borrar Mascotas",
    );
    expect((await h.text(tg, "/categorias borrar viajes")).replies[0]).toBe(
      "“Viajes” es de la lista base y no se puede borrar. Puedes ocultarla: /categorias ocultar Viajes",
    );
    expect((await h.text(tg, "/categorias borrar mascotas")).replies[0]).toBe(
      "🗑 Borré “Mascotas”. Los gastos que ya la usan la conservan.",
    );
    expect((await h.text(tg, "/categorias borrar qwxqwxq")).replies[0]).toBe(
      "❌ No encontré la categoría “qwxqwxq”. Mira la lista con /categorias",
    );
    expect((await h.text(tg, "/categorias ocultar vivenda")).replies[0]).toBe(
      "❌ No encontré la categoría “vivenda”. ¿Quisiste decir Vivienda?",
    );
  });

  it("offers own items as buttons in the draft", async () => {
    const { h, tg } = await loggedIn();
    await h.text(tg, "/categorias agregar Mascotas");
    await h.text(tg, "/metodos agregar Kontigo");
    const d = await h.text(tg, "10 usd croquetas");
    const cat = buttons(d.calls).find((b) => /^dc:uc\d+$/.test(b));
    expect(cat).toBeDefined();
    const m = await h.callback(tg, cat ?? "");
    const method = buttons(m.calls).find((b) => /^dm:um\d+$/.test(b));
    expect(method).toBeDefined();
    const done = await h.callback(tg, method ?? "");
    expect(done.replies[0]).toContain("Mascotas · Kontigo · Pagado");
  });

  it("are listed in the help and require a session", async () => {
    const { h, tg } = await loggedIn();
    expect((await h.text(tg, "/ayuda")).replies[0]).toContain("/categorias · /metodos");
    expect((await h.text(nextTgId(), "/categorias")).replies[0]).toContain("Inicia sesión");
  });
});

describe("Mini App with own items", () => {
  it("lists own items and accepts their codes", async () => {
    const { h, tg } = await loggedIn();
    await h.text(tg, "/categorias agregar Mascotas");
    await h.text(tg, "/categorias ocultar viajes");
    const auth = `tma ${await initDataFor(tg, env.BOT_TOKEN, Math.floor(now.getTime() / 1000) - 60)}`;
    const call = (path: string, init: RequestInit = {}) =>
      h.worker.fetch(
        new Request(`https://bot.example.com${path}`, {
          ...init,
          headers: { "content-type": "application/json", authorization: auth },
        }),
        env,
      );
    const catalog = (await (await call("/api/catalog")).json()) as {
      categories: { code: string; name: string }[];
    };
    const own = catalog.categories.find((c) => c.name === "Mascotas");
    expect(own?.code).toMatch(/^uc\d+$/);
    expect(catalog.categories.map((c) => c.name)).not.toContain("Viajes");

    const res = await call("/api/expenses", {
      method: "POST",
      body: JSON.stringify({
        amount: "10",
        currency: "USD",
        description: "croquetas",
        category: own?.code,
        method: "m3",
      }),
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { expense: { category: string } }).expense.category).toBe(
      "Mascotas",
    );
    const hidden = await call("/api/expenses", {
      method: "POST",
      body: JSON.stringify({
        amount: "10",
        currency: "USD",
        description: "hotel",
        category: "c10",
        method: "m3",
      }),
    });
    expect(hidden.status).toBe(400);
  });
});
