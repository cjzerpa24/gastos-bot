/** Monthly aggregation from expense rows (pure). */

export interface SummaryInputRow {
  category: string;
  paymentMethod: string;
  status: "Pagado" | "Pendiente" | "Parcial" | "Anulado";
  amountUsdCents: number | null;
  amountVesCents: number | null;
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
  };
}

/** Integer percent change, or null when there is nothing to compare against. */
export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) * 100) / previous);
}
