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
] as const;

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
