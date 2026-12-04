import { InlineKeyboard } from "grammy";
import type { PayError } from "../app/recurring/recurring";
import type { OccurrenceWithTemplate, RecurringRecord } from "../app/ports";
import { addDays, formatDate, formatDayMonth } from "../domain/dates";
import { formatMoney } from "../domain/money";
import { LAST_DAY } from "../domain/recurrence";
import { noRateMessage } from "./format-expenses";

/** Spanish texts and buttons for recurring expenses (PLAN 9.2.6). Short callback_data. */
export const RC = {
  pay: "rp:", // rp:<occurrence id>
  amount: "ra:",
  date: "rf:",
  skip: "rs:",
  pause: "rz:", // rz:<template id>
  resume: "rr:",
  edit: "re:",
  del: "rd:",
  delYes: "ry:",
  delNo: "rn",
} as const;

const WEEKDAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
const MONTHS_SHORT = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
];

export const amountLabel = (r: Pick<RecurringRecord, "amountCents" | "currency">) =>
  r.amountCents === null ? "monto variable" : formatMoney(r.amountCents, r.currency);

const dayLabel = (d: number | null) => (d === LAST_DAY ? "último" : String(d));

/** "mensual, día 5" · "quincenal, días 15 y último" · "semanal, los lunes" · "anual, 15 ene". */
export function frequencyLabel(r: RecurringRecord): string {
  switch (r.frequency) {
    case "monthly":
      return `mensual, día ${dayLabel(r.dayOfMonth)}`;
    case "semimonthly":
      return `quincenal, días ${dayLabel(r.dayOfMonth)} y ${dayLabel(r.secondDayOfMonth)}`;
    case "weekly":
      return `semanal, los ${WEEKDAYS[(r.weekday ?? 1) - 1] ?? ""}`;
    case "yearly":
      return `anual, ${String(r.dayOfMonth)} ${MONTHS_SHORT[(r.monthOfYear ?? 1) - 1] ?? ""}`;
  }
}

export function dueLabel(dueDate: string, today: string): string {
  if (dueDate === today) return "vence hoy";
  if (dueDate === addDays(today, 1)) return "vence mañana";
  return dueDate > today
    ? `vence el ${formatDayMonth(dueDate)}`
    : `venció el ${formatDayMonth(dueDate)}`;
}

export function occurrenceKeyboard(o: OccurrenceWithTemplate): InlineKeyboard {
  const id = String(o.id);
  if (o.template.amountCents === null) {
    return new InlineKeyboard()
      .text("✏️ Indicar monto", RC.amount + id)
      .text("⏭️ Omitir", RC.skip + id);
  }
  return new InlineKeyboard()
    .text("✅ Pagado", RC.pay + id)
    .text("✏️ Otro monto", RC.amount + id)
    .row()
    .text("📅 Otra fecha", RC.date + id)
    .text("⏭️ Omitir", RC.skip + id);
}

export function occurrenceLine(o: OccurrenceWithTemplate, today: string): string {
  return `🔁 ${o.template.description} · ${amountLabel(o.template)} · ${dueLabel(o.dueDate, today)}`;
}

/** Cron notice: the due notice, the auto pre-notice, or the 3-day follow-up. */
export function occurrenceNotice(
  o: OccurrenceWithTemplate & { kind: "notice" | "followup" },
  today: string,
): { text: string; keyboard: InlineKeyboard } {
  if (o.template.mode === "auto" && o.kind === "notice") {
    return {
      text: `🔁 ${o.template.description} · ${amountLabel(o.template)} · se registrará solo el ${formatDate(o.dueDate)}.`,
      keyboard: new InlineKeyboard().text("⏭️ Omitir esta vez", RC.skip + String(o.id)),
    };
  }
  const lead = o.kind === "followup" ? "⏰ Sigue pendiente:\n" : "";
  return { text: lead + occurrenceLine(o, today), keyboard: occurrenceKeyboard(o) };
}

export function payErrorText(e: PayError): string {
  switch (e.kind) {
    case "not_found":
      return "Ese pago ya no existe.";
    case "resolved":
      return "Ese pago ya estaba resuelto.";
    case "amount_required":
      return "Este recurrente tiene monto variable: toca ✏️ Indicar monto.";
    case "amount":
      return "❌ Monto inválido. Ejemplo: 25,50";
    case "catalog":
      return e.missing === "category"
        ? "La categoría de este recurrente ya no está en tu lista. Elígela con los botones."
        : "El método de pago de este recurrente ya no está en tu lista. Elígelo con los botones.";
    case "no_rate":
      return noRateMessage(e.date);
  }
}

export function autoFailedText(o: OccurrenceWithTemplate, e: PayError, today: string): string {
  return `🔁 No pude registrar solo «${o.template.description}» (${dueLabel(o.dueDate, today)}).\n${payErrorText(e)}`;
}
