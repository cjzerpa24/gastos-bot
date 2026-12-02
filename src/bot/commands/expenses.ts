import { monthlySummary } from "../../app/expenses/monthly-summary";
import { registerExpense } from "../../app/expenses/register-expense";
import { currentRate, setRate } from "../../app/rates/set-rate";
import { parseDate, parseMonthArg, todayCaracas } from "../../domain/dates";
import { parseRate } from "../../domain/parse-amount";
import { parseExpense } from "../../domain/parse-expense";
import type { BotContext } from "../context";
import {
  expenseConfirmation,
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

/** `/g <monto><moneda> …` — PLAN §5. */
export async function expenseCommand(ctx: BotContext, text = commandArgs(ctx)): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const now = ctx.app.deps.now();
  const parsed = parseExpense(text, now, todayCaracas(now), { requireCategoryAndMethod: true });
  if (!parsed.ok) {
    await ctx.reply(parseErrorMessage(parsed.error));
    return;
  }
  const { category, method, ...rest } = parsed.value;
  if (!category || !method) return; // guaranteed by requireCategoryAndMethod
  const r = await registerExpense(ctx.app.deps, session.userId, { ...rest, category, method });
  if (!r.ok) {
    await ctx.reply(noRateMessage(r.error.date));
    return;
  }
  await ctx.reply(expenseConfirmation(r.value.expense, r.value.rate));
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
  await setRate(ctx.app.deps.rates, session.userId, date, rate.value);
  await ctx.reply(rateSaved(date, rate.value));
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
