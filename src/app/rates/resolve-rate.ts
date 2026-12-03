import { addDays } from "../../domain/dates";
import type { MarketRatesRepo, RatesRepo } from "../ports";
import { MARKET_LOOKBACK_DAYS } from "./market-rates";

export type RateSource = "explicit" | "exact" | "bcv" | "recent";

export interface ResolvedRate {
  rateMilli: number;
  source: RateSource;
  /** Date of the rate used (for `recent`, to warn "Usé la tasa del dd/mm"). */
  rateDate: string;
}

export const RECENT_RATE_DAYS = 3;

type DatedRate = { rateDate: string; rateMilli: number } | null;

/**
 * Pure precedence rule (PLAN §5 and 6.2): explicit `t=` > the user's rate of that day > the BCV
 * rate in force that day > the user's latest rate of the 3 previous days.
 */
export function pickRate(input: {
  spentOn: string;
  explicit: number | null;
  exact: DatedRate;
  bcv?: DatedRate;
  recent: DatedRate;
}): ResolvedRate | null {
  if (input.explicit !== null) {
    return { rateMilli: input.explicit, source: "explicit", rateDate: input.spentOn };
  }
  if (input.exact)
    return { rateMilli: input.exact.rateMilli, source: "exact", rateDate: input.exact.rateDate };
  if (input.bcv)
    return { rateMilli: input.bcv.rateMilli, source: "bcv", rateDate: input.bcv.rateDate };
  if (input.recent) {
    return { rateMilli: input.recent.rateMilli, source: "recent", rateDate: input.recent.rateDate };
  }
  return null;
}

export async function resolveRate(
  rates: RatesRepo,
  userId: number,
  spentOn: string,
  explicit: number | null,
  market?: MarketRatesRepo,
): Promise<ResolvedRate | null> {
  if (explicit !== null) return pickRate({ spentOn, explicit, exact: null, recent: null });
  const exact = await rates.get(userId, spentOn);
  if (exact) return pickRate({ spentOn, explicit, exact, recent: null });
  const bcv = market
    ? await market.latestBetween("bcv", "USD/VES", addDays(spentOn, -MARKET_LOOKBACK_DAYS), spentOn)
    : null;
  if (bcv) return pickRate({ spentOn, explicit, exact, bcv, recent: null });
  const recent = await rates.latestBetween(
    userId,
    addDays(spentOn, -RECENT_RATE_DAYS),
    addDays(spentOn, -1),
  );
  return pickRate({ spentOn, explicit, exact, recent });
}
