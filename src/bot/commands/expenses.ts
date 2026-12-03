import { monthlySummary } from "../../app/expenses/monthly-summary";
import { marketHistory, marketSnapshot } from "../../app/rates/market-rates";
import { resolveRate } from "../../app/rates/resolve-rate";
import { currentRate, saveRate } from "../../app/rates/set-rate";
import { addDays, currentMonth, parseDate, parseMonthArg, todayCaracas } from "../../domain/dates";
import { parseRate } from "../../domain/parse-amount";
import { parseExpense } from "../../domain/parse-expense";
import { userCatalog, type BotContext } from "../context";
import { ratesKeyboard, summaryKeyboard } from "../menu";
import { draftPrompt, finalizeDraft, saveDraft, toDraftData } from "../flows/expense-draft";
import {
  invalidMonth,
  MARKET_DAYS_DEFAULT,
  MARKET_DAYS_MAX,
  marketEmpty,
  marketHistoryMessage,
  marketUsage,
  noRateMessage,
  parseErrorMessage,
  rateCurrent,
  rateErrorMessage,
  rateMissing,
  rateWithMarket,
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
    const rate = await resolveRate(
      ctx.app.deps.rates,
      session.userId,
      p.spentOn,
      null,
      ctx.app.deps.marketRates,
    );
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
  if (done.alert) await ctx.reply(done.alert);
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
    const { deps } = ctx.app;
    const [own, snapshot] = await Promise.all([
      deps.rates.get(session.userId, date),
      marketSnapshot(deps.marketRates, date),
    ]);
    if (snapshot.bcvUsd || snapshot.bcvEur || snapshot.usdt) {
      await ctx.reply(rateWithMarket({ date, today, own: own?.rateMilli ?? null, snapshot }), {
        reply_markup: ratesKeyboard(),
      });
      return;
    }
    const current = await currentRate(deps.rates, session.userId, date);
    await ctx.reply(
      current ? rateCurrent(current.rateDate, current.rateMilli, today) : rateMissing,
      { reply_markup: ratesKeyboard() },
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
  const current = month.value === currentMonth(ctx.app.deps.now());
  await ctx.reply(summaryMessage(r), current ? { reply_markup: summaryKeyboard() } : {});
}

/** `/mercado [días]` — daily BCV dollar, BCV euro and Binance P2P USDT rates (PLAN 6.2). */
export async function marketCommand(ctx: BotContext): Promise<void> {
  if (!ctx.app.session) return;
  const arg = commandArgs(ctx);
  const days = arg ? Number(arg) : MARKET_DAYS_DEFAULT;
  if (!Number.isInteger(days) || days < 1 || days > MARKET_DAYS_MAX) {
    await ctx.reply(marketUsage);
    return;
  }
  const today = todayCaracas(ctx.app.deps.now());
  // The BCV publishes the next business day's rate in the afternoon: include tomorrow.
  const rows = await marketHistory(
    ctx.app.deps.marketRates,
    addDays(today, -(days - 1)),
    addDays(today, 1),
  );
  await ctx.reply(rows.length ? marketHistoryMessage(rows) : marketEmpty);
}
