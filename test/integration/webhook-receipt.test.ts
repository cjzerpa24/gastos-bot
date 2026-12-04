import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { OcrUnavailableError, type ReceiptOcr } from "../../src/app/receipts/scan-receipt";
import { msgReceipt } from "../../src/bot/flows/receipt";
import { D1MarketRatesRepo } from "../../src/infra/d1/market-rates-repo";
import { makeHarness, registerViaBot, type ApiCall } from "../bot-harness";
import { nextTgId } from "../helpers";

const RECEIPT = `SENIAT
FARMATODO, C.A.
RIF: J-00030967-7
FECHA: 03-12-2026   HORA: 14:35
ACETAMINOFEN (E)   BS 350,00
SUBTTL             BS 1.160,00
IVA G16,00%        BS 111,72
TOTAL              BS 1.160,00
EFECTIVO 1         BS 1.160,00`;

/** OCR fake: the text for each photo file id (the bot downloads `photos/<id>.jpg`). */
function fakeOcr(texts: Record<string, string | Error>): ReceiptOcr & { seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    transcribe(image, mime) {
      const path = new TextDecoder().decode(image).replace(/^image:photos\//, "");
      seen.push(`${path} ${mime}`);
      const t = texts[path.replace(/\.jpg$/, "")];
      if (t instanceof Error) return Promise.reject(t);
      return Promise.resolve(t ?? "");
    },
  };
}

const callbacksOf = (calls: ApiCall[]) =>
  (
    calls.filter((c) => c.method === "sendMessage").at(-1)?.payload.reply_markup as
      { inline_keyboard?: { callback_data?: string }[][] } | undefined
  )?.inline_keyboard
    ?.flat()
    .map((b) => b.callback_data) ?? [];

const now = new Date("2026-12-15T19:00:00Z"); // 15/12/2026 15:00 Caracas

describe("receipt photos", () => {
  it("reads TOTAL, business and FECHA, converts with that day's rate and asks category/method", async () => {
    const ocr = fakeOcr({ r1: RECEIPT });
    const h = makeHarness({ now: () => now, ocr });
    const tg = await registerViaBot(h, nextTgId());
    await h.text(tg, "/tasa 300 d=2026-12-03");
    await h.text(tg, "/tasa 400"); // today's rate must NOT be used

    const r = await h.photo(tg, "r1");
    expect(ocr.seen).toEqual(["r1.jpg image/jpeg"]); // the largest size
    expect(r.replies[0]).toBe(msgReceipt.reading);
    expect(r.replies[1]).toBe(
      "🧾 Factura leída\n" +
        "🏪 FARMATODO, C.A.\n" +
        "📅 03/12/2026\n" +
        "💸 Bs. 1.160,00 → $3.87 (tasa 300,00)\n\n" +
        `${msgReceipt.fixHint}\n\n` +
        "¿Qué categoría?",
    );
    expect(callbacksOf(r.calls)).toContain("dc:c5");

    await h.callback(tg, "dc:c5");
    const done = await h.callback(tg, "dm:m4");
    const confirmation = done.calls.find((c) => c.method === "editMessageText")?.payload.text;
    expect(confirmation).toContain("✅ Gasto #1 registrado");
    expect(confirmation).toContain("📅 03/12/2026 · Salud");
    expect(confirmation).toContain("Bs. 1.160,00 → $3.87 (tasa 300,00)");
    expect(confirmation).toContain("📝 FARMATODO, C.A.");
  });

  it("uses the BCV rate in force on the receipt date", async () => {
    await new D1MarketRatesRepo(env.DB).upsert({
      market: "bcv",
      pair: "USD/VES",
      rateDate: "2044-02-09",
      rateMilli: 500_000,
      sourceUpdatedAt: "2044-02-08T21:00:00.000Z",
    });
    const ocr = fakeOcr({ r2: "SENIAT\nBODEGON MAX\nFECHA 10/02/2044\nTOTAL 1.000,00" });
    const h = makeHarness({ now: () => new Date("2044-02-12T15:00:00Z"), ocr });
    const tg = await registerViaBot(h, nextTgId());
    const r = await h.photo(tg, "r2");
    expect(r.replies[1]).toContain("💸 Bs. 1.000,00 → $2.00 (tasa BCV 500,00)");
  });

  it("falls back to today and to 'Factura', and says which rate day it used", async () => {
    const ocr = fakeOcr({ r3: "TOTAL BS 250,00" });
    const h = makeHarness({ now: () => now, ocr });
    const tg = await registerViaBot(h, nextTgId());
    await h.text(tg, "/tasa 250 d=2026-12-13");
    const r = await h.photo(tg, "r3");
    expect(r.replies[1]).toContain("🏪 Factura (no encontré el nombre del comercio)");
    expect(r.replies[1]).toContain("📅 15/12/2026 (no encontré la fecha; usé hoy)");
    expect(r.replies[1]).toContain("→ $1.00 (tasa 250,00 del 13/12)");
  });

  it("explains a missing TOTAL, a missing rate and OCR failures", async () => {
    const ocr = fakeOcr({
      blurry: "SENIAT\nALGO",
      norate: "SENIAT\nTIENDA\nFECHA 01-12-2026\nTOTAL 10,00",
      boom: new Error("ai_overloaded"),
    });
    const h = makeHarness({ now: () => now, ocr });
    const tg = await registerViaBot(h, nextTgId());
    expect((await h.photo(tg, "blurry")).replies[1]).toBe(msgReceipt.noTotal);
    expect((await h.photo(tg, "norate")).replies[1]).toBe(msgReceipt.noRate("2026-12-01"));
    expect((await h.photo(tg, "boom")).replies[1]).toBe(msgReceipt.failed);
    // Nothing was left half-done: no draft is waiting.
    expect((await h.text(tg, "hola")).replies[0]).toContain("No entendí");
  });

  it("says when the daily Workers AI quota is used up or the model is restricted, and alerts the admin once", async () => {
    const ocr = fakeOcr({
      q1: new OcrUnavailableError("quota"),
      q2: new OcrUnavailableError("quota"),
      denied: new OcrUnavailableError("restricted"),
    });
    const h = makeHarness({ now: () => new Date("2026-12-16T19:00:00Z"), ocr });
    const tg = await registerViaBot(h, nextTgId());
    const start = h.calls.length;
    expect((await h.photo(tg, "q1")).replies[1]).toBe(msgReceipt.quota);
    expect((await h.photo(tg, "q2")).replies[1]).toBe(msgReceipt.quota);
    expect((await h.photo(tg, "denied")).replies[1]).toBe(msgReceipt.restricted);
    const toAdmin = h.calls
      .slice(start)
      .filter(
        (c) => c.method === "sendMessage" && c.payload.chat_id === Number(env.ADMIN_TELEGRAM_ID),
      )
      .map((c) => String(c.payload.text));
    expect(toAdmin).toHaveLength(2);
    expect(toAdmin[0]).toContain("cuota diaria");
    expect(toAdmin[1]).toContain("rechazó el modelo");
  });

  it("limits receipt reads per user and day", async () => {
    const ocr = fakeOcr({});
    let clock = new Date("2026-12-17T15:00:00Z");
    const h = makeHarness({ now: () => clock, ocr });
    const tg = await registerViaBot(h, nextTgId());
    const limit = 15;
    for (let i = 0; i < limit; i++) {
      expect((await h.photo(tg, `p${String(i)}`)).replies[1]).toBe(msgReceipt.noTotal);
    }
    expect((await h.photo(tg, "one-more")).replies).toEqual([msgReceipt.userLimit(limit)]);
    expect(ocr.seen).toHaveLength(limit);
    // Another user is not affected, and the counter resets the next Caracas day.
    const other = await registerViaBot(h, nextTgId());
    expect((await h.photo(other, "x")).replies[0]).toBe(msgReceipt.reading);
    clock = new Date("2026-12-18T04:30:00Z"); // 00:30 Caracas
    expect((await h.photo(tg, "next-day")).replies[0]).toBe(msgReceipt.reading);
  });

  it("asks to confirm a receipt date older than 90 days", async () => {
    const old = RECEIPT.replace("03-12-2026", "03-12-2025");
    const ocr = fakeOcr({ a: old, b: old });
    const h = makeHarness({ now: () => now, ocr });
    const tg = await registerViaBot(h, nextTgId());
    await h.text(tg, "/tasa 300 d=2025-12-03");
    await h.text(tg, "/tasa 400");

    const r = await h.photo(tg, "a");
    expect(r.replies[1]).toContain("📅 03/12/2025");
    expect(r.replies[1]).toContain(msgReceipt.oldDate("2025-12-03"));
    expect(callbacksOf(r.calls)).toEqual(["rd:ok", "rd:today", "dx"]);
    // Typing instead of tapping keeps the question.
    expect((await h.text(tg, "hola")).replies[0]).toContain("Elige una opción con los botones");

    // Keep the date: category/method buttons, then the expense uses that day's rate.
    const ok = await h.callback(tg, "rd:ok");
    expect(ok.replies[0]).toContain("03/12/2025");
    await h.callback(tg, "dc:c5");
    expect((await h.callback(tg, "dm:m4")).replies[0]).toContain("tasa 300,00");

    // Use today: the expense gets today's date and rate.
    await h.photo(tg, "b");
    const today = await h.callback(tg, "rd:today");
    expect(today.replies[0]).toContain("15/12/2026");
    await h.callback(tg, "dc:c5");
    expect((await h.callback(tg, "dm:m4")).replies[0]).toContain("tasa 400,00");
  });

  it("rejects non-images and files that are too large", async () => {
    const h = makeHarness({ now: () => now, ocr: fakeOcr({}) });
    const tg = await registerViaBot(h, nextTgId());
    expect(
      (await h.photo(tg, "pdf", { document: { mime_type: "application/pdf" } })).replies,
    ).toEqual([msgReceipt.notImage]);
    expect(
      (await h.photo(tg, "big", { document: { mime_type: "image/png", file_size: 3_000_000 } }))
        .replies,
    ).toEqual([msgReceipt.tooLarge]);
    expect((await h.photo(tg, "huge", { sizes: [2_000_000, 4_000_000] })).replies).toEqual([
      msgReceipt.tooLarge,
    ]);
    // A large photo falls back to a smaller size that fits.
    const ocr2 = fakeOcr({ "mid-s0": RECEIPT });
    const h2 = makeHarness({ now: () => now, ocr: ocr2 });
    const tg2 = await registerViaBot(h2, nextTgId());
    await h2.photo(tg2, "mid", { sizes: [400_000, 2_500_000] });
    expect(ocr2.seen).toEqual(["mid-s0.jpg image/jpeg"]);
    // An image sent as a file keeps its type.
    await h2.photo(tg2, "png", { document: { mime_type: "image/png", file_size: 1000 } });
    expect(ocr2.seen.at(-1)).toBe("png.jpg image/png");
  });

  it("needs a session, and says so when OCR is not configured", async () => {
    const h = makeHarness({ now: () => now });
    const tg = nextTgId();
    expect((await h.photo(tg, "x")).replies[0]).toContain("Inicia sesión");
    await registerViaBot(h, tg);
    expect((await h.photo(tg, "x")).replies).toEqual([msgReceipt.disabled]);
    expect(h.downloads).toEqual([]);
  });

  it("with waitUntil, the webhook answers first and the OCR runs in the background", async () => {
    const ocr = fakeOcr({ bg: "SENIAT\nTIENDA\nTOTAL 300,00" });
    const h = makeHarness({ now: () => now, ocr });
    const tg = await registerViaBot(h, nextTgId());
    await h.text(tg, "/tasa 300");
    const tasks: Promise<unknown>[] = [];
    const start = h.calls.length;
    const update = h.message(tg, {
      photo: [{ file_id: "bg", file_unique_id: "u", width: 1, height: 1, file_size: 10 }],
    });
    const res = await h.worker.fetch(
      new Request("https://bot.example.com/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": env.WEBHOOK_SECRET,
        },
        body: JSON.stringify(update),
      }),
      env,
      { waitUntil: (t) => tasks.push(t) },
    );
    expect(res.status).toBe(200);
    expect(tasks).toHaveLength(1);
    await Promise.all(tasks);
    const texts = h.calls
      .slice(start)
      .filter((c) => c.method === "sendMessage")
      .map((c) => String(c.payload.text));
    expect(texts[0]).toBe(msgReceipt.reading);
    expect(texts[1]).toContain("💸 Bs. 300,00 → $1.00");
  });
});
