import { monthRange, type Month } from "../../domain/dates";
import { centsToDecimal, milliToDecimal } from "../../domain/money";
import type { ExpenseRecord, ExpensesRepo } from "../ports";

/** Same columns as the Excel template (PLAN §6). */
export const CSV_HEADER = [
  "Fecha",
  "Descripción",
  "Categoría",
  "Moneda de pago",
  "Monto pagado",
  "Tasa (VES por USD)",
  "Monto USD",
  "Monto VES",
  "Método de pago",
  "Estado",
  "Observación",
  // Added at the end so existing spreadsheets keep their column order (PLAN 8.9.3).
  "Fuente tasa",
  // PLAN 9.2.10: the recurring expense it came from (its description when it was paid).
  "Recurrente",
] as const;

const RATE_SOURCE_LABEL = {
  bcv: "BCV",
  exact: "Propia del día",
  recent: "Propia de un día anterior",
  explicit: "Indicada al registrar",
} as const;

/** "" without a rate; "Anterior" for expenses saved before the source was recorded. */
export function rateSourceLabel(e: Pick<ExpenseRecord, "rateMilli" | "rateSource">): string {
  if (e.rateMilli === null) return "";
  return e.rateSource ? RATE_SOURCE_LABEL[e.rateSource] : "Anterior";
}

const BOM = "﻿";

/** Quotes when needed and neutralizes spreadsheet formulas (CSV injection). */
export function csvCell(value: string): string {
  let v = value;
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsvRow(e: ExpenseRecord): string {
  return [
    e.spentOn,
    e.description,
    e.category,
    e.currency,
    centsToDecimal(e.amountCents),
    e.rateMilli === null ? "" : milliToDecimal(e.rateMilli),
    e.amountUsdCents === null ? "" : centsToDecimal(e.amountUsdCents),
    e.amountVesCents === null ? "" : centsToDecimal(e.amountVesCents),
    e.paymentMethod,
    e.status,
    e.note ?? "",
    rateSourceLabel(e),
    e.recurringId === null ? "" : e.description,
  ]
    .map(csvCell)
    .join(",");
}

/** UTF-8 with BOM, `,` separator, ISO dates, `.` decimals, CRLF line endings. */
export function buildCsv(rows: ExpenseRecord[]): string {
  return BOM + [CSV_HEADER.join(","), ...rows.map(toCsvRow)].join("\r\n") + "\r\n";
}

export async function exportMonthCsv(
  deps: { expenses: ExpensesRepo },
  userId: number,
  month: Month,
): Promise<{ filename: string; bytes: Uint8Array; count: number }> {
  const { start, end } = monthRange(month);
  const rows = await deps.expenses.listBetween(userId, start, end);
  return {
    filename: `gastos-${month}.csv`,
    bytes: new TextEncoder().encode(buildCsv(rows)),
    count: rows.length,
  };
}
