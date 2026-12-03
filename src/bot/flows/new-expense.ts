import type { Currency } from "../../domain/money";
import { formatMoney } from "../../domain/money";
import { formatAmountInput, parseAmountInput } from "../../domain/parse-expense";
import { clearFlow, setFlow, type BotContext } from "../context";
import { parseErrorMessage } from "../format-expenses";
import { currencyKeyboard } from "../menu";

/**
 * Menu "➕ Nuevo gasto": asks amount → currency (buttons) → description, then hands the result
 * to the same path as `/g`, which asks for whatever category/method is missing with buttons.
 */
export const NEW_EXPENSE_FLOW = "new_expense";

export const msgNewExpense = {
  askAmount:
    "💵 ¿Cuánto gastaste? Escribe el monto, por ejemplo: 25 o 12.000 bs\n" +
    "📷 O envía la foto de la factura fiscal y la leo por ti.",
  askCurrency: "¿En qué moneda?",
  askDescription: (amount: string) =>
    `📝 ${amount}. ¿En qué fue?\n` +
    "Ejemplo: almuerzo — o con categoría y método: almuerzo comida pm",
  expired: "⌛ Ese gasto ya no está en curso. Toca ➕ Nuevo gasto de nuevo.",
} as const;

type SendExpense = (ctx: BotContext, text: string) => Promise<void>;

export async function startNewExpense(ctx: BotContext): Promise<void> {
  await setFlow(ctx, NEW_EXPENSE_FLOW, "amount");
  await ctx.reply(msgNewExpense.askAmount);
}

function readData(
  data: Record<string, unknown>,
): { amountCents: number; currency?: Currency } | null {
  const { amountCents, currency } = data;
  if (typeof amountCents !== "number" || !Number.isInteger(amountCents) || amountCents <= 0) {
    return null;
  }
  if (currency === "USD" || currency === "VES") return { amountCents, currency };
  return { amountCents };
}

async function askDescription(ctx: BotContext, amountCents: number, currency: Currency) {
  await setFlow(ctx, NEW_EXPENSE_FLOW, "description", { amountCents, currency });
  await ctx.reply(msgNewExpense.askDescription(formatMoney(amountCents, currency)));
}

/** Currency picked with the inline buttons (callback `mn:cur:USD|VES`). */
export async function pickCurrency(ctx: BotContext, currency: Currency): Promise<void> {
  const conv = ctx.app.conversation;
  const d =
    conv?.flow === NEW_EXPENSE_FLOW && conv.step === "currency" ? readData(conv.data) : null;
  if (!d) {
    await ctx.answerCallbackQuery({ text: msgNewExpense.expired });
    await ctx.editMessageReplyMarkup().catch(() => undefined);
    return;
  }
  await ctx.answerCallbackQuery();
  await ctx.editMessageReplyMarkup().catch(() => undefined);
  await askDescription(ctx, d.amountCents, currency);
}

export async function handleNewExpenseStep(
  ctx: BotContext,
  step: string,
  data: Record<string, unknown>,
  sendExpense: SendExpense,
): Promise<void> {
  const text = (ctx.message?.text ?? "").trim();

  if (step === "amount") {
    const r = parseAmountInput(text);
    if (!r.ok) {
      await ctx.reply(
        parseErrorMessage(r.error).replace(/Ejemplo: .*$/, "Ejemplo: 25 o 12.000 bs"),
      );
      return;
    }
    const { amountCents, currency, rest } = r.value;
    if (rest && currency) {
      // The whole expense typed at once ("25 usd almuerzo comida pm").
      await clearFlow(ctx);
      await sendExpense(ctx, text);
      return;
    }
    if (!currency) {
      await setFlow(ctx, NEW_EXPENSE_FLOW, "currency", { amountCents });
      await ctx.reply(msgNewExpense.askCurrency, { reply_markup: currencyKeyboard() });
      return;
    }
    await askDescription(ctx, amountCents, currency);
    return;
  }

  const d = readData(data);
  if (!d) {
    await clearFlow(ctx);
    await ctx.reply(msgNewExpense.expired);
    return;
  }

  if (step === "currency") {
    // Typed instead of tapped: "usd", "$", "bs"…
    const r = parseAmountInput(`1 ${text}`);
    const currency = r.ok && !r.value.rest ? r.value.currency : null;
    if (!currency) {
      await ctx.reply(msgNewExpense.askCurrency, { reply_markup: currencyKeyboard() });
      return;
    }
    await askDescription(ctx, d.amountCents, currency);
    return;
  }

  if (step === "description" && d.currency) {
    await clearFlow(ctx);
    await sendExpense(ctx, `${formatAmountInput(d.amountCents)} ${d.currency} ${text}`);
  }
}
