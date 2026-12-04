import type { Bot } from "grammy";
import { changeStatus, undoExpense } from "../app/expenses/manage-expenses";
import { byCode } from "../domain/catalog";
import { todayCaracas } from "../domain/dates";
import { confirmDelete } from "./commands/manage";
import { clearFlow, userCatalog, type BotContext } from "./context";
import {
  DRAFT_FLOW,
  draftPrompt,
  finalizeDraft,
  parseDraftData,
  saveDraft,
  type DraftData,
} from "./flows/expense-draft";
import { expenseConfirmation } from "./format-expenses";
import { categoryKeyboard, confirmationKeyboard, methodKeyboard } from "./keyboards";

async function currentDraft(ctx: BotContext): Promise<DraftData | null> {
  const conv = ctx.app.conversation;
  const d = conv?.flow === DRAFT_FLOW ? parseDraftData(conv.data) : null;
  if (!d) {
    await ctx.answerCallbackQuery({
      text: "⌛ Ese borrador ya no existe. Envía el gasto de nuevo.",
    });
    await ctx.editMessageReplyMarkup().catch(() => undefined);
  }
  return d;
}

async function advance(ctx: BotContext, d: DraftData): Promise<void> {
  await ctx.answerCallbackQuery();
  const prompt = draftPrompt(d, await userCatalog(ctx));
  if (prompt) {
    await saveDraft(ctx, d);
    await ctx.editMessageText(prompt.text, { reply_markup: prompt.keyboard });
    return;
  }
  const done = await finalizeDraft(ctx, d);
  await ctx.editMessageText(done.text, done.keyboard ? { reply_markup: done.keyboard } : {});
  if (done.alert) await ctx.reply(done.alert);
}

export function registerCallbacks(bot: Bot<BotContext>): void {
  bot.callbackQuery(/^dc:(u?c\d+)$/, async (ctx) => {
    const d = await currentDraft(ctx);
    if (!d) return;
    const { categories } = await userCatalog(ctx);
    if (byCode(categories, ctx.match[1] ?? "")) d.category = ctx.match[1] ?? null;
    await advance(ctx, d);
  });

  bot.callbackQuery(/^dm:(u?m\d+)$/, async (ctx) => {
    const d = await currentDraft(ctx);
    if (!d) return;
    const { methods } = await userCatalog(ctx);
    if (byCode(methods, ctx.match[1] ?? "")) d.method = ctx.match[1] ?? null;
    await advance(ctx, d);
  });

  bot.callbackQuery(["dca", "dma"], async (ctx) => {
    const d = await currentDraft(ctx);
    if (!d) return;
    await ctx.answerCallbackQuery();
    const catalog = await userCatalog(ctx);
    const kb =
      ctx.callbackQuery.data === "dca"
        ? categoryKeyboard(catalog.categories, false)
        : methodKeyboard(catalog.methods, false);
    await ctx.editMessageReplyMarkup({ reply_markup: kb });
  });

  // Old receipt date (PLAN 8.6.4): keep it, or use today's date.
  bot.callbackQuery(["rd:ok", "rd:today"], async (ctx) => {
    const d = await currentDraft(ctx);
    if (!d) return;
    if (ctx.callbackQuery.data === "rd:today") d.spentOn = todayCaracas(ctx.app.deps.now());
    await advance(ctx, d);
  });

  bot.callbackQuery("dx", async (ctx) => {
    if (ctx.app.conversation?.flow === DRAFT_FLOW) await clearFlow(ctx);
    await ctx.answerCallbackQuery();
    await ctx.editMessageText("❌ Gasto descartado.");
  });

  bot.callbackQuery(/^u:(\d+)$/, async (ctx) => {
    const session = ctx.app.session;
    if (!session) return;
    const id = Number(ctx.match[1]);
    const r = await undoExpense(ctx.app.deps, session.userId, id);
    if (!r.ok) {
      await ctx.answerCallbackQuery({
        text:
          r.error === "expired"
            ? `Pasaron más de 10 minutos. Usa /borrar ${id}.`
            : `No encontré el gasto #${id}.`,
        show_alert: true,
      });
      return;
    }
    await ctx.answerCallbackQuery({ text: "Gasto deshecho" });
    await ctx.editMessageText(`↩️ Gasto #${id} deshecho.`);
  });

  bot.callbackQuery(/^p:(\d+)$/, async (ctx) => {
    const session = ctx.app.session;
    if (!session) return;
    const id = Number(ctx.match[1]);
    const e = await changeStatus(ctx.app.deps, session.userId, id, "Pendiente");
    if (!e) {
      await ctx.answerCallbackQuery({ text: `No encontré el gasto #${id}.`, show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery({ text: "Marcado como pendiente" });
    await ctx.editMessageText(expenseConfirmation(e, null), {
      reply_markup: confirmationKeyboard(e.number, false),
    });
  });

  bot.callbackQuery(/^del:(\d+)$/, (ctx) => confirmDelete(ctx, Number(ctx.match[1])));

  bot.callbackQuery("delno", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText("Listo, no borré nada.");
  });
}
