import { budgetSummaryLine } from "../domain/budget";
import type { MonthlySummaryResult } from "../app/expenses/monthly-summary";
import type { ExpenseRecord } from "../app/ports";
import type { MarketDay, MarketSnapshot } from "../app/rates/market-rates";
import type { ResolvedRate } from "../app/rates/resolve-rate";
import { BASE_CATALOG, type Catalog, type LookupError } from "../domain/catalog";
import { formatDate, formatDayMonth, monthLabel, monthName } from "../domain/dates";
import { formatMoney, formatRate, formatUsd, formatVes } from "../domain/money";
import { formatEurUsd } from "../domain/market-rates";
import type { AmountError } from "../domain/parse-amount";
import type { ExpenseParseError } from "../domain/parse-expense";
import { EXAMPLE_EXPENSE } from "./format";

/** Spanish messages for expenses, rates and summaries. */

const EX = `Ejemplo: ${EXAMPLE_EXPENSE}`;

function amountErrorText(e: AmountError): string {
  switch (e) {
    case "zero":
      return "El monto debe ser mayor que 0.";
    case "negative":
      return "El monto no puede ser negativo.";
    case "too_many_decimals":
      return "El monto admite máximo 2 decimales (ej.: 25,50).";
    case "invalid":
      return "No entendí el monto. Usa por ejemplo 25, 25,50 o 1.234,56.";
  }
}

export function lookupErrorText(
  what: "categoría" | "método de pago" | "estado",
  e: LookupError,
): string {
  if (e.kind === "ambiguous") {
    const names = e.candidates.map((c) => c.name).join(", ");
    return `“${e.input}” puede ser ${names}. Escribe un poco más.`;
  }
  return `No conozco ${what === "categoría" ? "la categoría" : what === "estado" ? "el estado" : "el método de pago"} “${e.input}”.`;
}

export function categoriesHelp(catalog: Catalog = BASE_CATALOG): string {
  return catalog.categories.map((c) => `• ${c.name}: ${c.aliases.join(", ")}`).join("\n");
}

export function methodsHelp(catalog: Catalog = BASE_CATALOG): string {
  const cash = catalog.methods.some((m) => m.code === "m1" || m.code === "m2");
  return [
    ...(cash ? ["• efectivo (USD o Bs. según la moneda)"] : []),
    ...catalog.methods.map((m) => `• ${m.name}: ${m.aliases.join(", ")}`),
  ].join("\n");
}

export function parseErrorMessage(e: ExpenseParseError, catalog: Catalog = BASE_CATALOG): string {
  const lead = "❌ ";
  switch (e.kind) {
    case "missing_amount":
      return `${lead}Empieza con el monto y la moneda. ${EX}`;
    case "amount":
      return `${lead}${amountErrorText(e.error)} ${EX}`;
    case "missing_currency":
      return `${lead}Indica la moneda después del monto: usd, $, bs o ves. ${EX}`;
    case "unknown_currency":
      return `${lead}Moneda desconocida “${e.input}”. Usa usd, $, bs o ves. ${EX}`;
    case "missing_description":
      return `${lead}Falta la descripción del gasto. ${EX}`;
    case "description_too_long":
      return `${lead}La descripción es muy larga (máximo 200 caracteres).`;
    case "duplicate":
      return `${lead}Usaste ${e.token} más de una vez. ${EX}`;
    case "empty_token":
      return `${lead}Falta el valor después de ${e.token}. ${EX}`;
    case "category":
      return `${lead}${lookupErrorText("categoría", e.error)}\n\nCategorías:\n${categoriesHelp(catalog)}`;
    case "method":
      return `${lead}${lookupErrorText("método de pago", e.error)}\n\nMétodos:\n${methodsHelp(catalog)}`;
    case "status":
      return `${lead}${lookupErrorText("estado", e.error)} Usa !pagado, !pendiente, !parcial o !anulado.`;
    case "invalid_date":
      return `${lead}Fecha inválida “${e.input}”. Usa d=hoy, d=ayer, d=15/11 o d=2026-11-15.`;
    case "rate":
      return `${lead}Tasa inválida: ${amountErrorText(e.error).replace("El monto", "La tasa")} Ejemplo: t=305,50`;
    case "missing_category":
      return `${lead}Falta la categoría: escribe una de estas palabras. ${EX}\n\nCategorías:\n${categoriesHelp(catalog)}`;
    case "missing_method":
      return `${lead}Falta el método de pago: escribe una de estas palabras. ${EX}\n\nMétodos:\n${methodsHelp(catalog)}`;
  }
}

export function noRateMessage(date: string): string {
  return `❌ No tengo tasa para ${formatDayMonth(date)}. Envía /tasa 305,50 o agrega t=… al gasto.`;
}

export function expenseConfirmation(e: ExpenseRecord, rate: ResolvedRate | null): string {
  const lines = [`✅ Gasto #${e.number} registrado`];
  lines.push(`📅 ${formatDate(e.spentOn)} · ${e.category} · ${e.paymentMethod} · ${e.status}`);
  const paid = formatMoney(e.amountCents, e.currency);
  if (e.rateMilli === null) {
    lines.push(`💸 ${paid} (sin tasa)`);
  } else {
    const other =
      e.currency === "USD" ? formatVes(e.amountVesCents ?? 0) : formatUsd(e.amountUsdCents ?? 0);
    const label = rate?.source === "bcv" ? "tasa BCV" : "tasa";
    lines.push(`💸 ${paid} → ${other} (${label} ${formatRate(e.rateMilli)})`);
  }
  lines.push(`📝 ${e.description}`);
  if (e.note) lines.push(`🗒 ${e.note}`);
  if (rate?.source === "recent") lines.push(`ℹ️ Usé la tasa del ${formatDayMonth(rate.rateDate)}.`);
  return lines.join("\n");
}

export function expenseLine(e: ExpenseRecord): string {
  const usd =
    e.amountUsdCents !== null && e.currency === "VES" ? ` (${formatUsd(e.amountUsdCents)})` : "";
  const status = e.status === "Pagado" ? "" : ` · ${e.status}`;
  return `#${e.number} · ${formatDayMonth(e.spentOn)} · ${formatMoney(e.amountCents, e.currency)}${usd} · ${e.description} · ${e.category}${status}`;
}

export function rateSaved(date: string, rateMilli: number, filled = 0): string {
  const head = `✅ Tasa del ${formatDate(date)}: ${formatRate(rateMilli)} Bs/USD`;
  if (filled === 0) return head;
  const what =
    filled === 1
      ? "1 gasto de ese día que no tenía tasa"
      : `${filled} gastos de ese día que no tenían tasa`;
  return `${head}\n🔄 Completé ${what}.`;
}

export function rateCurrent(date: string, rateMilli: number, today: string): string {
  const when = date === today ? "de hoy" : `del ${formatDate(date)}`;
  return `💱 Tasa vigente (${when}): ${formatRate(rateMilli)} Bs/USD\nPara cambiarla: /tasa 305,50`;
}

/** `/tasa` without a value when market rates are available. */
export function rateWithMarket(input: {
  date: string;
  today: string;
  own: number | null;
  snapshot: MarketSnapshot;
}): string {
  const { date, today, own, snapshot } = input;
  const when = date === today ? "de hoy" : `del ${formatDate(date)}`;
  const lines = [
    own !== null
      ? `💱 Tu tasa ${when}: ${formatRate(own)} Bs/USD (la uso en tus gastos)`
      : snapshot.bcvUsd
        ? `💱 No cargaste tasa ${when}: tus gastos usan la BCV.`
        : `💱 No cargaste tasa ${when}.`,
    "",
    `📊 Tasas del ${formatDate(date)}`,
  ];
  const { bcvUsd, bcvEur, usdt } = snapshot;
  if (bcvUsd) lines.push(`• BCV dólar: ${formatRate(bcvUsd.rateMilli)} Bs`);
  if (bcvEur) {
    const eurUsd = bcvUsd ? ` (1 € = ${formatEurUsd(bcvEur.rateMilli, bcvUsd.rateMilli)} $)` : "";
    lines.push(`• BCV euro: ${formatRate(bcvEur.rateMilli)} Bs${eurUsd}`);
  }
  if (usdt) lines.push(`• USDT Binance P2P: ${formatRate(usdt.rateMilli)} Bs`);
  lines.push("", "Tu propia tasa: /tasa 305,50 · Historial: /mercado");
  return lines.join("\n");
}

export const MARKET_DAYS_DEFAULT = 7;
export const MARKET_DAYS_MAX = 31;

export const marketEmpty =
  "📊 Aún no tengo tasas del mercado. Se actualizan solas a las 9:00 y a las 17:30.";
export const marketUsage = `Muestra las tasas de los últimos días (máximo ${String(MARKET_DAYS_MAX)}). Ejemplo: /mercado 15`;

export function marketHistoryMessage(days: readonly MarketDay[]): string {
  const cell = (v: number | null) => (v === null ? "—" : formatRate(v));
  return [
    "📊 Tasas por día (Bs.)",
    "fecha · BCV dólar · BCV euro · USDT Binance P2P",
    ...days.map(
      (d) =>
        `${formatDayMonth(d.date)} · $ ${cell(d.bcvUsd)} · € ${cell(d.bcvEur)} · USDT ${cell(d.usdt)}`,
    ),
  ].join("\n");
}

export const rateMissing = "💱 Aún no cargaste ninguna tasa. Envíala así: /tasa 305,50";

export function rateErrorMessage(e: AmountError | "invalid_date" | "missing"): string {
  if (e === "invalid_date") return "❌ Fecha inválida. Usa d=hoy, d=ayer, d=15/11 o d=2026-11-15.";
  if (e === "missing") return "❌ Uso: /tasa 305,50 [d=fecha]";
  return `❌ ${amountErrorText(e).replace("El monto", "La tasa").replace("2 decimales (ej.: 25,50)", "3 decimales (ej.: 305,50)")} Ejemplo: /tasa 305,50`;
}

const plural = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

/** PLAN 9.2.7: "🔁 Recurrentes del mes: 5 · $120.00 — 3 pagados · 1 pendiente · 1 omitido". */
export function recurringSummaryLines(r: MonthlySummaryResult): string[] {
  const rec = r.recurring;
  if (!rec) return [];
  const ap = rec.approx ? "≈" : "";
  const parts = [
    rec.paid ? plural(rec.paid, "pagado", "pagados") : "",
    rec.pending ? plural(rec.pending, "pendiente", "pendientes") : "",
    rec.skipped ? plural(rec.skipped, "omitido", "omitidos") : "",
  ].filter(Boolean);
  const lines = [
    `🔁 Recurrentes del mes: ${String(rec.count)} · ${ap}${formatUsd(rec.totalUsdCents)} — ${parts.join(" · ")}`,
  ];
  const p = r.projection;
  if (p) {
    lines.push(
      `📈 Gastado ${formatUsd(p.spentUsdCents)} + por pagar ${ap}${formatUsd(p.toPayUsdCents)} = proyectado ${ap}${formatUsd(p.projectedUsdCents)}`,
    );
  }
  return lines;
}

export function summaryMessage(r: MonthlySummaryResult): string {
  const s = r.summary;
  const title = `📊 Resumen de ${monthLabel(r.month)}`;
  const recurring = recurringSummaryLines(r);
  const budgets = [
    ...(recurring.length ? ["", ...recurring] : []),
    ...(r.budgets.length ? ["", "🎯 Presupuestos", ...r.budgets.map(budgetSummaryLine)] : []),
  ];
  if (s.count === 0) {
    return [
      `${title}\nNo hay gastos registrados en ese mes.${s.voided ? ` (${s.voided} anulados)` : ""}`,
      ...budgets,
    ].join("\n");
  }
  const lines = [title];
  lines.push(
    `Total: ${formatUsd(s.totalUsdCents)} · ${formatVes(s.totalVesCents)} (${s.count} ${s.count === 1 ? "gasto" : "gastos"})`,
  );
  if (r.changePct !== null) {
    const sign = r.changePct > 0 ? "+" : "";
    lines.push(`vs. ${monthName(r.previousMonth)}: ${sign}${r.changePct} %`);
  }
  lines.push("", "Por categoría");
  for (const b of s.byCategory) lines.push(`• ${b.name}  ${formatUsd(b.usdCents)}  ${b.pct} %`);
  lines.push("Por método");
  for (const b of s.byMethod) lines.push(`• ${b.name}  ${formatUsd(b.usdCents)}`);
  if (s.pending.count) {
    lines.push(`⏳ Pendientes/parciales: ${s.pending.count} · ${formatUsd(s.pending.usdCents)}`);
  }
  const src = s.rateSources;
  if (src.bcv > 0 && src.own > 0) {
    lines.push(
      `💱 Tasas usadas: ${src.bcv} BCV · ${src.own} ${src.own === 1 ? "propia" : "propias"}`,
    );
  }
  const notes: string[] = [];
  notes.push("Anulados excluidos.");
  if (s.withoutVes) {
    notes.push(
      `${s.withoutVes} ${s.withoutVes === 1 ? "gasto en USD sin tasa no suma" : "gastos en USD sin tasa no suman"} al total en Bs.`,
    );
  }
  lines.push(`(${notes.join(" ")})`);
  lines.push(...budgets);
  return lines.join("\n");
}

export const invalidMonth =
  "❌ Mes inválido. Usa /resumen, /resumen 2026-11, /resumen 11 o /resumen anterior.";
