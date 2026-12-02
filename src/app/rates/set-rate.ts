import { computeAmounts } from "../expenses/register-expense";
import type { ExpensesRepo, RateRecord, RatesRepo } from "../ports";

export async function setRate(
  rates: RatesRepo,
  userId: number,
  rateDate: string,
  rateMilli: number,
): Promise<RateRecord> {
  const record = { userId, rateDate, rateMilli, source: "manual" };
  await rates.upsert(record);
  return record;
}

/**
 * Saves the rate for `rateDate` and fills in the expenses of that same day that were saved
 * without a rate (Decisiones 2026-12-02). Expenses that already have a rate are never touched.
 */
export async function saveRate(
  deps: { rates: RatesRepo; expenses: ExpensesRepo },
  userId: number,
  rateDate: string,
  rateMilli: number,
): Promise<{ rate: RateRecord; filled: number }> {
  const rate = await setRate(deps.rates, userId, rateDate, rateMilli);
  let filled = 0;
  for (const e of await deps.expenses.listMissingRate(userId, rateDate)) {
    const { usd, ves } = computeAmounts(e.currency, e.amountCents, rateMilli);
    if (usd === null || ves === null) continue; // unreachable: rateMilli > 0
    if (
      await deps.expenses.fillRate(userId, e.id, {
        rateMilli,
        amountUsdCents: usd,
        amountVesCents: ves,
      })
    )
      filled++;
  }
  return { rate, filled };
}

/** The rate in force on `date`: that day's or the latest earlier one. */
export function currentRate(rates: RatesRepo, userId: number, date: string) {
  return rates.latestOnOrBefore(userId, date);
}
