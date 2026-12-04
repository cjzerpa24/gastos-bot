import type { Message } from "grammy/types";
import {
  isOldReceiptDate,
  OcrUnavailableError,
  OLD_RECEIPT_DAYS,
  reserveReceiptRead,
  scanReceipt,
  type ReceiptOcr,
  type ScannedReceipt,
} from "../../app/receipts/scan-receipt";
import { alertAdmin } from "../../app/scheduled/dispatcher";
import { formatDate, formatDayMonth, todayCaracas } from "../../domain/dates";
import { formatRate, formatUsd, formatVes } from "../../domain/money";
import { MAX_RECEIPT_BYTES } from "../../infra/telegram-file";
import { log } from "../../log";
import { setFlow, userCatalog, type BotContext } from "../context";
import {
  DRAFT_FLOW,
  draftPrompt,
  RECEIPT_DATE_STEP,
  receiptDateKeyboard,
  saveDraft,
  type DraftData,
} from "./expense-draft";

/**
 * Photo of a SENIAT receipt → OCR → draft expense in Bs. (TOTAL, business name, FECHA and the
 * rate of that date) → the usual category/method buttons of the draft flow.
 */

export const msgReceipt = {
  reading: "🔎 Leyendo la factura… dame unos segundos.",
  disabled: "📷 La lectura de facturas no está activada en este bot.",
  notImage: "📷 Envía la factura como foto (JPG, PNG o WebP).",
  tooLarge: "📷 La imagen es muy pesada. Envíala como foto, no como archivo.",
  noTotal:
    "😕 No encontré el TOTAL en la factura. Prueba con una foto más nítida, de frente y con buena luz, " +
    "o regístrala con ➕ Nuevo gasto.",
  noRate: (date: string) =>
    `💱 No tengo tasa para el ${formatDate(date)} (fecha de la factura). ` +
    `Cárgala con /tasa 305,50 d=${date} y vuelve a enviar la foto.`,
  failed:
    "😕 No pude leer la factura en este momento. Intenta de nuevo en un rato o regístrala con ➕ Nuevo gasto.",
  quota:
    "📷 La lectura de facturas llegó a su límite de hoy; vuelve a estar disponible a las 8:00 p. m. " +
    "(hora de Caracas). Mientras tanto, regístrala con ➕ Nuevo gasto.",
  restricted:
    "📷 La lectura de facturas no está disponible por ahora. Mientras tanto, regístrala con ➕ Nuevo gasto.",
  userLimit: (n: number) =>
    `📷 Ya leí ${String(n)} facturas tuyas hoy, el máximo por día. Mañana puedes enviar más. ` +
    "Mientras tanto, regístrala con ➕ Nuevo gasto.",
  oldDate: (date: string) =>
    `⚠️ La fecha de la factura (${formatDate(date)}) tiene más de ${String(OLD_RECEIPT_DAYS)} días. ` +
    "¿Es correcta? A veces el año se lee mal.",
  fallbackDescription: "Factura",
  fixHint: "Si algo está mal, toca ❌ Cancelar y regístralo con ➕ Nuevo gasto.",
} as const;

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

type Picked = { fileId: string; mimeType: string } | { error: string };

/** The photo size to read: the largest one under the download limit. */
export function pickReceiptImage(message: Message | undefined): Picked {
  if (message?.photo?.length) {
    const fits = message.photo.filter((p) => (p.file_size ?? 0) <= MAX_RECEIPT_BYTES);
    const best = fits.at(-1);
    return best ? { fileId: best.file_id, mimeType: "image/jpeg" } : { error: msgReceipt.tooLarge };
  }
  const doc = message?.document;
  if (!doc?.mime_type || !IMAGE_TYPES.has(doc.mime_type)) return { error: msgReceipt.notImage };
  if ((doc.file_size ?? 0) > MAX_RECEIPT_BYTES) return { error: msgReceipt.tooLarge };
  return { fileId: doc.file_id, mimeType: doc.mime_type };
}

export function receiptSummary(r: ScannedReceipt): string {
  const rate =
    r.rate.source === "bcv"
      ? `tasa BCV ${formatRate(r.rate.rateMilli)}`
      : r.rate.rateDate === r.date
        ? `tasa ${formatRate(r.rate.rateMilli)}`
        : `tasa ${formatRate(r.rate.rateMilli)} del ${formatDayMonth(r.rate.rateDate)}`;
  return [
    "🧾 Factura leída",
    `🏪 ${r.business ?? `${msgReceipt.fallbackDescription} (no encontré el nombre del comercio)`}`,
    `📅 ${formatDate(r.date)}${r.dateFound ? "" : " (no encontré la fecha; usé hoy)"}`,
    `💸 ${formatVes(r.totalVesCents)} → ${formatUsd(r.totalUsdCents)} (${rate})`,
  ].join("\n");
}

async function readReceipt(
  ctx: BotContext,
  ocr: ReceiptOcr,
  download: (path: string) => Promise<Uint8Array>,
  file: { fileId: string; mimeType: string },
): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const info = await ctx.api.getFile(file.fileId);
  if (!info.file_path) throw new Error("telegram_file_without_path");
  const image = await download(info.file_path);
  const r = await scanReceipt(ctx.app.deps, ocr, session.userId, image, file.mimeType);
  if (!r.ok) {
    await ctx.reply(
      r.error.kind === "no_rate" ? msgReceipt.noRate(r.error.date) : msgReceipt.noTotal,
    );
    return;
  }
  const s = r.value;
  const draft: DraftData = {
    amountCents: s.totalVesCents,
    currency: "VES",
    rateMilli: null, // resolved again on save: same rate, and the confirmation keeps its label
    spentOn: s.date,
    status: "Pagado",
    description: s.business ?? msgReceipt.fallbackDescription,
    note: null,
    category: null,
    method: null,
    categoryInput: null,
    methodInput: null,
  };
  const prompt = draftPrompt(draft, await userCatalog(ctx));
  if (!prompt) return;
  if (s.dateFound && isOldReceiptDate(s.date, todayCaracas(ctx.app.deps.now()))) {
    // Possible misread year: confirm the date before asking for the category (PLAN 8.6.4).
    await setFlow(ctx, DRAFT_FLOW, RECEIPT_DATE_STEP, { ...draft });
    await ctx.reply(`${receiptSummary(s)}\n\n${msgReceipt.oldDate(s.date)}`, {
      reply_markup: receiptDateKeyboard(),
    });
    return;
  }
  await saveDraft(ctx, draft);
  // The draft header repeats amount/description/date: show the receipt summary instead.
  const question = prompt.text.split("\n").slice(1).join("\n");
  await ctx.reply(`${receiptSummary(s)}\n\n${msgReceipt.fixHint}\n\n${question}`, {
    reply_markup: prompt.keyboard,
  });
}

/** One alert per kind and day to ADMIN_TELEGRAM_ID, if set. Never throws. */
async function notifyAdmin(ctx: BotContext, kind: "quota" | "restricted"): Promise<void> {
  const { deps } = ctx.app;
  const adminId = deps.config.adminTelegramId;
  if (!adminId) return;
  const text =
    kind === "quota"
      ? "⚠️ Gastos Bot: Workers AI agotó la cuota diaria; la lectura de facturas vuelve a las 8:00 p. m. (Caracas)."
      : "⚠️ Gastos Bot: Workers AI rechazó el modelo de OCR (403/5035). Revisa OCR_MODEL o la licencia del modelo.";
  await alertAdmin(
    deps,
    async (t) => {
      await ctx.api.sendMessage(adminId, t);
    },
    `ocr_${kind}`,
    text,
  );
}

const errorCode = (e: unknown) =>
  (e instanceof Error ? e.message : "unknown").replace(/bot[^/\s]+\//g, "bot***/").slice(0, 120);

export function makeReceiptHandler(opts: {
  ocr: ReceiptOcr | null | undefined;
  download: (path: string) => Promise<Uint8Array>;
}) {
  return async (ctx: BotContext): Promise<void> => {
    if (!ctx.app.session) return;
    const { ocr } = opts;
    if (!ocr) {
      await ctx.reply(msgReceipt.disabled);
      return;
    }
    const picked = pickReceiptImage(ctx.message);
    if ("error" in picked) {
      await ctx.reply(picked.error);
      return;
    }
    const { deps } = ctx.app;
    const limit = deps.config.ocrDailyLimitPerUser;
    if (!(await reserveReceiptRead(deps, ctx.app.session.userId, limit))) {
      await ctx.reply(msgReceipt.userLimit(limit));
      return;
    }
    await ctx.reply(msgReceipt.reading);
    // OCR can take several seconds: run it after answering the webhook when possible.
    const task = readReceipt(ctx, ocr, opts.download, picked).catch(async (e: unknown) => {
      if (e instanceof OcrUnavailableError) {
        log.warn("receipt_ocr_unavailable", { update_id: ctx.update.update_id, kind: e.kind });
        await ctx.reply(msgReceipt[e.kind]).catch(() => undefined);
        await notifyAdmin(ctx, e.kind);
        return;
      }
      log.error("receipt_error", { update_id: ctx.update.update_id, error: errorCode(e) });
      await ctx.reply(msgReceipt.failed).catch(() => undefined);
    });
    if (ctx.app.background) ctx.app.background(task);
    else await task;
  };
}
