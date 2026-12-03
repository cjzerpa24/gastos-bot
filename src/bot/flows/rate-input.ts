import { InlineKeyboard } from "grammy";
import { saveRate } from "../../app/rates/set-rate";
import { addDays, formatDate, formatDayMonth, parseDate, todayCaracas } from "../../domain/dates";
import { parseRate } from "../../domain/parse-amount";
import { clearFlow, setFlow, type BotContext } from "../context";
import { rateErrorMessage, rateSaved } from "../format-expenses";
import { MN } from "../menu";

/**
 * "✏️ Cargar una tasa" button: asks the day (Hoy / Ayer buttons or a typed date), then the
 * value, and saves it like `/tasa 305,50 d=<fecha>`.
 */
export const RATE_INPUT_FLOW = "rate_input";

export const msgRateInput = {
  askDate: "📅 ¿De qué día es la tasa?",
  askTypedDate: "📅 Escribe la fecha. Ejemplo: 03/12 o 03/12/2026",
  invalidDate: "❌ No entendí la fecha. Ejemplo: 03/12, 03/12/2026 o ayer",
  futureDate: "❌ Esa fecha aún no llega. Escribe una fecha de hoy o anterior. Ejemplo: 03/12",
  askValue: (date: string) => `✏️ Tasa del ${formatDate(date)} en Bs por dólar. Ejemplo: 305,50`,
  expired: "⌛ Eso ya no está en curso. Toca 💱 Tasas de nuevo.",
} as const;

const dateKeyboard = (today: string) =>
  new InlineKeyboard()
    .text(`Hoy · ${formatDayMonth(today)}`, MN.rateToday)
    .text(`Ayer · ${formatDayMonth(addDays(today, -1))}`, MN.rateYesterday)
    .row()
    .text("📅 Otra fecha", MN.rateOther);

export async function startRateInput(ctx: BotContext): Promise<void> {
  await setFlow(ctx, RATE_INPUT_FLOW, "date");
  await ctx.reply(msgRateInput.askDate, {
    reply_markup: dateKeyboard(todayCaracas(ctx.app.deps.now())),
  });
}

async function askValue(ctx: BotContext, date: string): Promise<string> {
  await setFlow(ctx, RATE_INPUT_FLOW, "value", { date });
  return msgRateInput.askValue(date);
}

/** Date buttons: `daysBack` 0 (hoy) / 1 (ayer), or null for "otra fecha" (typed). */
export async function pickRateDate(ctx: BotContext, daysBack: number | null): Promise<void> {
  const conv = ctx.app.conversation;
  if (conv?.flow !== RATE_INPUT_FLOW || conv.step !== "date") {
    await ctx.answerCallbackQuery({ text: msgRateInput.expired });
    await ctx.editMessageReplyMarkup().catch(() => undefined);
    return;
  }
  await ctx.answerCallbackQuery();
  const text =
    daysBack === null
      ? msgRateInput.askTypedDate
      : await askValue(ctx, addDays(todayCaracas(ctx.app.deps.now()), -daysBack));
  await ctx.editMessageText(text).catch(() => undefined);
}

export async function handleRateInputStep(
  ctx: BotContext,
  step: string,
  data: Record<string, unknown>,
): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const text = (ctx.message?.text ?? "").trim();
  const now = ctx.app.deps.now();

  if (step === "date") {
    const d = parseDate(text, now);
    if (!d.ok) {
      await ctx.reply(msgRateInput.invalidDate);
      return;
    }
    if (d.value > todayCaracas(now)) {
      await ctx.reply(msgRateInput.futureDate);
      return;
    }
    await ctx.reply(await askValue(ctx, d.value));
    return;
  }

  const date = typeof data.date === "string" ? data.date : null;
  if (!date) {
    await clearFlow(ctx);
    await ctx.reply(msgRateInput.expired);
    return;
  }
  const r = parseRate(text);
  if (!r.ok) {
    await ctx.reply(rateErrorMessage(r.error));
    return;
  }
  await clearFlow(ctx);
  const saved = await saveRate(ctx.app.deps, session.userId, date, r.value);
  await ctx.reply(rateSaved(date, r.value, saved.filled));
}
