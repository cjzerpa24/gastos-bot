import { monthlySummary } from "../../app/expenses/monthly-summary";
import { resolveRate } from "../../app/rates/resolve-rate";
import { currentRate, saveRate } from "../../app/rates/set-rate";
import { parseDate, parseMonthArg, todayCaracas } from "../../domain/dates";
import { parseRate } from "../../domain/parse-amount";
import { parseExpense } from "../../domain/parse-expense";
import { userCatalog, type BotContext } from "../context";
import { draftPrompt, finalizeDraft, saveDraft, toDraftData } from "../flows/expense-draft";
import {
  invalidMonth,
  noRateMessage,
  parseErrorMessage,
  rateCurrent,
  rateErrorMessage,
  rateMissing,
  rateSaved,
  summaryMessage,
} from "../format-expenses";

/** Text after the command (`/g@Bot 25 usd …` → `25 usd …`). */
export function commandArgs(ctx: BotContext): string {
  return typeof ctx.match === "string" ? ctx.match.trim() : "";
}

/** `/g <monto><moneda> …` — PLAN §5. Missing/unknown `#`/`@` open a draft with buttons. */
export async function expenseCommand(ctx: BotContext, text = commandArgs(ctx)): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const now = ctx.app.deps.now();
  const catalog = await userCatalog(ctx);
  const parsed = parseExpense(text, now, todayCaracas(now), {
    requireCategoryAndMethod: false,
    catalog,
  });
  if (!parsed.ok) {
    await ctx.reply(parseErrorMessage(parsed.error, catalog));
    return;
  }
  const p = parsed.value;
  // Fail fast on a missing VES rate instead of after the user picks from the keyboards.
  if (p.currency === "VES" && p.rateMilli === null) {
    const rate = await resolveRate(ctx.app.deps.rates, session.userId, p.spentOn, null);
    if (!rate) {
      await ctx.reply(noRateMessage(p.spentOn));
      return;
    }
  }
  const draft = toDraftData(p);
  const prompt = draftPrompt(draft, catalog);
  if (prompt) {
    await saveDraft(ctx, draft);
    await ctx.reply(prompt.text, { reply_markup: prompt.keyboard });
    return;
  }
  const done = await finalizeDraft(ctx, draft);
  await ctx.reply(done.text, done.keyboard ? { reply_markup: done.keyboard } : {});
}

/** `/tasa [valor] [d=fecha]` */
export async function rateCommand(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const now = ctx.app.deps.now();
  const today = todayCaracas(now);
  const args = commandArgs(ctx).split(/\s+/).filter(Boolean);

  let date = today;
  const values: string[] = [];
  for (const a of args) {
    if (a.toLowerCase().startsWith("d=")) {
      const d = parseDate(a.slice(2), now);
      if (!d.ok) {
        await ctx.reply(rateErrorMessage("invalid_date"));
        return;
      }
      date = d.value;
    } else {
      values.push(a);
    }
  }

  if (values.length === 0) {
    const current = await currentRate(ctx.app.deps.rates, session.userId, date);
    await ctx.reply(
      current ? rateCurrent(current.rateDate, current.rateMilli, today) : rateMissing,
    );
    return;
  }
  if (values.length > 1) {
    await ctx.reply(rateErrorMessage("missing"));
    return;
  }
  const rate = parseRate(values[0] ?? "");
  if (!rate.ok) {
    await ctx.reply(rateErrorMessage(rate.error));
    return;
  }
  const saved = await saveRate(ctx.app.deps, session.userId, date, rate.value);
  await ctx.reply(rateSaved(date, rate.value, saved.filled));
}

/** `/resumen [YYYY-MM | MM | anterior]` */
export async function summaryCommand(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const month = parseMonthArg(commandArgs(ctx), ctx.app.deps.now());
  if (!month.ok) {
    await ctx.reply(invalidMonth);
    return;
  }
  const r = await monthlySummary(ctx.app.deps, session.userId, month.value);
  await ctx.reply(summaryMessage(r));
}
