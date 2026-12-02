import { addDays } from "../../domain/dates";
import type { RatesRepo } from "../ports";

export type RateSource = "explicit" | "exact" | "recent";

export interface ResolvedRate {
  rateMilli: number;
  source: RateSource;
  /** Date of the rate used (for `recent`, to warn "Usé la tasa del dd/mm"). */
  rateDate: string;
}

export const RECENT_RATE_DAYS = 3;

/** Pure precedence rule (PLAN §5): explicit `t=` > same day > latest of the 3 previous days. */
export function pickRate(input: {
  spentOn: string;
  explicit: number | null;
  exact: { rateDate: string; rateMilli: number } | null;
  recent: { rateDate: string; rateMilli: number } | null;
}): ResolvedRate | null {
  if (input.explicit !== null) {
    return { rateMilli: input.explicit, source: "explicit", rateDate: input.spentOn };
  }
  if (input.exact)
    return { rateMilli: input.exact.rateMilli, source: "exact", rateDate: input.exact.rateDate };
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
): Promise<ResolvedRate | null> {
  if (explicit !== null) return pickRate({ spentOn, explicit, exact: null, recent: null });
  const exact = await rates.get(userId, spentOn);
  const recent = exact
    ? null
    : await rates.latestBetween(userId, addDays(spentOn, -RECENT_RATE_DAYS), addDays(spentOn, -1));
  return pickRate({ spentOn, explicit, exact, recent });
}
