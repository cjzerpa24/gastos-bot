import { addDays, todayCaracas } from "../../domain/dates";
import { computeAmounts } from "../expenses/register-expense";
import type { AppDeps } from "../deps";
import type { RateRecord } from "../ports";
import { MARKET_LOOKBACK_DAYS } from "./market-rates";
import { pickRate, RECENT_RATE_DAYS } from "./resolve-rate";

/** Most expenses filled per run (one UPDATE statement; see PLAN 8.4). */
export const BACKFILL_MAX = 20;

const latest = <T extends { rateDate: string }>(xs: T[]): T | null =>
  xs.reduce<T | null>((best, x) => (!best || x.rateDate > best.rateDate ? x : best), null);

/**
 * Fills the rate of recent expenses saved without one (e.g. before the BCV rate came in), with
 * the same precedence as `resolveRate` for each owner. Four queries whatever the number of
 * expenses; never touches an expense that already has a rate.
 */
export async function backfillMissingRates(
  deps: Pick<AppDeps, "scheduledReads" | "marketRates" | "now">,
  limit: number = BACKFILL_MAX,
): Promise<{ candidates: number; filled: number }> {
  const today = todayCaracas(deps.now());
  const from = addDays(today, -MARKET_LOOKBACK_DAYS);
  const missing = await deps.scheduledReads.missingRates(from, today, limit);
  if (missing.length === 0) return { candidates: 0, filled: 0 };

  const ids = [...new Set(missing.map((e) => e.userId))];
  const [own, market] = await Promise.all([
    deps.scheduledReads.ownRatesForUsers(ids, addDays(from, -RECENT_RATE_DAYS), today),
    deps.marketRates.listBetween(addDays(from, -MARKET_LOOKBACK_DAYS), today),
  ]);
  const bcv = market.filter((q) => q.market === "bcv" && q.pair === "USD/VES");

  const fills = [];
  for (const e of missing) {
    const mine = own.filter((r: RateRecord) => r.userId === e.userId);
    const rate = pickRate({
      spentOn: e.spentOn,
      explicit: null,
      exact: mine.find((r) => r.rateDate === e.spentOn) ?? null,
      bcv: latest(
        bcv.filter(
          (q) => q.rateDate <= e.spentOn && q.rateDate >= addDays(e.spentOn, -MARKET_LOOKBACK_DAYS),
        ),
      ),
      recent: latest(
        mine.filter(
          (r) => r.rateDate < e.spentOn && r.rateDate >= addDays(e.spentOn, -RECENT_RATE_DAYS),
        ),
      ),
    });
    if (!rate) continue;
    const { usd, ves } = computeAmounts(e.currency, e.amountCents, rate.rateMilli);
    if (usd === null || ves === null) continue;
    fills.push({
      userId: e.userId,
      id: e.id,
      rateMilli: rate.rateMilli,
      rateSource: rate.source,
      amountUsdCents: usd,
      amountVesCents: ves,
    });
  }
  const filled = await deps.scheduledReads.fillRates(fills);
  return { candidates: missing.length, filled };
}
