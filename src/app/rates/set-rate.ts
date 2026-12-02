import type { RateRecord, RatesRepo } from "../ports";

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

/** The rate in force on `date`: that day's or the latest earlier one. */
export function currentRate(rates: RatesRepo, userId: number, date: string) {
  return rates.latestOnOrBefore(userId, date);
}
