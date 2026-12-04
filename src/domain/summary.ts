/** Monthly aggregation from expense rows (pure). */

export interface SummaryInputRow {
  category: string;
  paymentMethod: string;
  status: "Pagado" | "Pendiente" | "Parcial" | "Anulado";
  amountUsdCents: number | null;
  amountVesCents: number | null;
  /** Where the rate came from (PLAN 8.9); null/absent when unknown. */
  rateSource?: "explicit" | "exact" | "bcv" | "recent" | null;
}

export interface Bucket {
  name: string;
  usdCents: number;
  count: number;
  /** Share of the USD total, rounded to an integer percent. */
  pct: number;
}

export interface MonthSummary {
  count: number;
  totalUsdCents: number;
  totalVesCents: number;
  byCategory: Bucket[];
  byMethod: Bucket[];
  pending: { count: number; usdCents: number };
  /** Non-voided rows without a VES amount (USD saved without a rate). */
  withoutVes: number;
  voided: number;
  /** Non-voided expenses by rate origin: BCV, or the user's own (same day, earlier day, t=). */
  rateSources: { bcv: number; own: number };
}

function bucketize(rows: SummaryInputRow[], key: (r: SummaryInputRow) => string, total: number) {
  const map = new Map<string, { usdCents: number; count: number }>();
  for (const r of rows) {
    const b = map.get(key(r)) ?? { usdCents: 0, count: 0 };
    b.usdCents += r.amountUsdCents ?? 0;
    b.count += 1;
    map.set(key(r), b);
  }
  return [...map.entries()]
    .map(([name, b]) => ({
      name,
      ...b,
      pct: total > 0 ? Math.round((b.usdCents * 100) / total) : 0,
    }))
    .sort((a, b) => b.usdCents - a.usdCents || a.name.localeCompare(b.name));
}

export function summarize(all: SummaryInputRow[]): MonthSummary {
  const rows = all.filter((r) => r.status !== "Anulado");
  const totalUsdCents = rows.reduce((s, r) => s + (r.amountUsdCents ?? 0), 0);
  const totalVesCents = rows.reduce((s, r) => s + (r.amountVesCents ?? 0), 0);
  const pendingRows = rows.filter((r) => r.status === "Pendiente" || r.status === "Parcial");
  return {
    count: rows.length,
    totalUsdCents,
    totalVesCents,
    byCategory: bucketize(rows, (r) => r.category, totalUsdCents),
    byMethod: bucketize(rows, (r) => r.paymentMethod, totalUsdCents),
    pending: {
      count: pendingRows.length,
      usdCents: pendingRows.reduce((s, r) => s + (r.amountUsdCents ?? 0), 0),
    },
    withoutVes: rows.filter((r) => r.amountVesCents === null).length,
    voided: all.length - rows.length,
    rateSources: {
      bcv: rows.filter((r) => r.rateSource === "bcv").length,
      own: rows.filter((r) => r.rateSource && r.rateSource !== "bcv").length,
    },
  };
}

/** Integer percent change, or null when there is nothing to compare against. */
export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) * 100) / previous);
}

export interface SeriesRow {
  spentOn: string;
  status: SummaryInputRow["status"];
  amountUsdCents: number | null;
}

export interface TimeSeries {
  granularity: "day" | "month";
  points: { key: string; usdCents: number }[];
}

/** Longer ranges are grouped by month so the bar chart stays readable. */
export const MAX_DAILY_POINTS = 62;

/** USD spent per day (or per month for long ranges) in `[from, to]`, zero-filled; no voided rows. */
export function timeSeries(rows: SeriesRow[], from: string, to: string): TimeSeries {
  const days =
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  const granularity = days > MAX_DAILY_POINTS ? "month" : "day";
  const keyOf = (date: string) => (granularity === "day" ? date : date.slice(0, 7));
  const totals = new Map<string, number>();
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
    totals.set(keyOf(d), 0);
  }
  for (const r of rows) {
    const k = keyOf(r.spentOn);
    if (r.status === "Anulado" || !totals.has(k)) continue;
    totals.set(k, (totals.get(k) ?? 0) + (r.amountUsdCents ?? 0));
  }
  return { granularity, points: [...totals].map(([key, usdCents]) => ({ key, usdCents })) };
}
