import { saveRate } from "../../app/rates/set-rate";
import { todayCaracas } from "../../domain/dates";
import { parseRate } from "../../domain/parse-amount";
import { clearFlow, setFlow, type BotContext } from "../context";
import { rateErrorMessage, rateSaved } from "../format-expenses";

/** "✏️ Cargar mi tasa de hoy" button: asks for the value, then saves it like `/tasa 305,50`. */
export const RATE_INPUT_FLOW = "rate_input";

export async function startRateInput(ctx: BotContext): Promise<void> {
  await setFlow(ctx, RATE_INPUT_FLOW, "value");
  await ctx.reply("✏️ Escribe tu tasa de hoy en Bs por dólar. Ejemplo: 305,50");
}

export async function handleRateInputStep(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const r = parseRate((ctx.message?.text ?? "").trim());
  if (!r.ok) {
    await ctx.reply(rateErrorMessage(r.error));
    return;
  }
  await clearFlow(ctx);
  const today = todayCaracas(ctx.app.deps.now());
  const saved = await saveRate(ctx.app.deps, session.userId, today, r.value);
  await ctx.reply(rateSaved(today, r.value, saved.filled));
}
