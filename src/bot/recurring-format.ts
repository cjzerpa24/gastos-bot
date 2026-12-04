import { InlineKeyboard } from "grammy";
import type {
  BudgetWarning,
  PaidOccurrence,
  PayError,
  RecurringError,
} from "../app/recurring/recurring";
import { budgetAlertMessage } from "../domain/budget";
import type { CatalogEntry } from "../domain/catalog";
import type { ParsedRecurring, RecurringParseError } from "../domain/parse-recurring";
import { formatUsd } from "../domain/money";
import type { OccurrenceWithTemplate, RecurringRecord } from "../app/ports";
import { addDays, formatDate, formatDayMonth } from "../domain/dates";
import { formatMoney } from "../domain/money";
import { LAST_DAY } from "../domain/recurrence";
import { expenseConfirmation, noRateMessage, parseErrorMessage } from "./format-expenses";
import { confirmationKeyboard } from "./keyboards";

/** Spanish texts and buttons for recurring expenses (PLAN 9.2.6). Short callback_data. */
export const RC = {
  pay: "rp:", // rp:<occurrence id>
  amount: "ra:",
  date: "rf:",
  skip: "rs:",
  pause: "rz:", // rz:<template id>
  resume: "rr:",
  edit: "re:",
  del: "rk:",
  delYes: "ry:",
  delNo: "rn",
  view: "rv:", // rv:<template id>
  pendingList: "rl",
  /** Wizard (`/recurrente` without text): rw:<step>:<value>. */
  wizard: "rw:",
  newOne: "rw:new",
  wizardCancel: "rw:x",
  wizardSave: "rw:ok",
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

export const amountLabel = (r: Pick<ParsedRecurring, "amountCents" | "currency">) =>
  r.amountCents === null ? "monto variable" : formatMoney(r.amountCents, r.currency);

const dayLabel = (d: number | null) => (d === LAST_DAY ? "último" : String(d));

/** "mensual, día 5" · "quincenal, días 15 y último" · "semanal, los lunes" · "anual, 15 ene". */
export function frequencyLabel(
  r: Pick<
    RecurringRecord,
    "frequency" | "dayOfMonth" | "secondDayOfMonth" | "weekday" | "monthOfYear"
  >,
): string {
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

/** Reply after paying an occurrence: the expense confirmation, plus the budget alert if any. */
export function paidReply(p: PaidOccurrence): {
  text: string;
  keyboard: InlineKeyboard;
  alert?: string;
} {
  const e = p.expense;
  return {
    text: `🔁 ${p.occurrence.template.description}: pagado\n${expenseConfirmation(e, p.rate)}`,
    keyboard: confirmationKeyboard(e.number, false),
    ...(p.budgetAlert ? { alert: budgetAlertMessage(p.budgetAlert) } : {}),
  };
}

export const skippedText = (o: OccurrenceWithTemplate) =>
  `⏭️ Omitido: ${o.template.description} del ${formatDate(o.dueDate)}. No se registró ningún gasto.`;

/** 9.2.11: the template alone takes more than 80 % of its category's monthly budget. */
export function budgetWarningText(w: BudgetWarning): string {
  return `🎯 Ojo: este recurrente suma ≈${formatUsd(w.monthlyUsdCents)} al mes, más del 80 % de tu presupuesto de ${w.category} (${formatUsd(w.budgetUsdCents)}).`;
}

const modeLabel = (r: Pick<ParsedRecurring, "mode">) =>
  r.mode === "auto" ? "se registra solo" : "te pido confirmación";

const remindLabel = (n: number) =>
  n === 0 ? "aviso el mismo día" : n === 1 ? "aviso 1 día antes" : `aviso ${String(n)} días antes`;

/** Multi-line description of a template (wizard summary and detail view). */
export function recurringDetail(r: ParsedRecurring): string {
  const lines = [
    `🔁 ${r.description} · ${amountLabel(r)}`,
    `${r.category} · ${r.paymentMethod}`,
    `📆 ${frequencyLabel(r)} · ${modeLabel(r)} · ${remindLabel(r.remindDaysBefore)}`,
  ];
  const since = `desde el ${formatDate(r.startDate)}`;
  lines.push(r.endDate ? `${since} hasta el ${formatDate(r.endDate)}` : since);
  return lines.join("\n");
}

export function templateView(r: RecurringRecord, next: string | null): string {
  const lines = [recurringDetail(r)];
  if (r.paused) lines.push("⏸️ Pausado");
  else lines.push(next ? `Próximo: ${formatDate(next)}` : "Sin próximas fechas.");
  return lines.join("\n");
}

export function templateKeyboard(r: RecurringRecord): InlineKeyboard {
  const id = String(r.id);
  return new InlineKeyboard()
    .text(r.paused ? "▶️ Reanudar" : "⏸️ Pausar", (r.paused ? RC.resume : RC.pause) + id)
    .text("✏️ Editar", RC.edit + id)
    .text("🗑️ Eliminar", RC.del + id);
}

export const deleteConfirmText = (r: RecurringRecord) =>
  `¿Eliminar «${r.description}»? Los gastos ya registrados se conservan.`;

export const deleteConfirmKeyboard = (id: number) =>
  new InlineKeyboard().text("🗑️ Sí, eliminar", RC.delYes + String(id)).text("Cancelar", RC.delNo);

/** `/recurrentes`: one line per template, and a button per template to manage it. */
export function recurringList(
  items: readonly { recurring: RecurringRecord; next: string | null }[],
): { text: string; keyboard: InlineKeyboard } {
  const kb = new InlineKeyboard();
  if (items.length === 0) {
    return {
      text:
        "🔁 Aún no tienes gastos recurrentes (alquiler, internet, suscripciones…).\n\n" +
        "Toca ➕ Nuevo o escribe, por ejemplo:\n/recurrente 20 usd internet zelle mensual dia=5",
      keyboard: kb.text("➕ Nuevo", RC.newOne),
    };
  }
  const lines = items.map(({ recurring: r, next }, i) => {
    const when = r.paused ? "⏸️ pausado" : next ? `próximo ${formatDayMonth(next)}` : "terminado";
    return `${String(i + 1)}. ${r.description} · ${amountLabel(r)} · ${frequencyLabel(r)} · ${when}`;
  });
  items.forEach(({ recurring: r }, i) => {
    kb.text(`${String(i + 1)}. ${r.description}`.slice(0, 40), RC.view + String(r.id));
    if (i % 2 === 1) kb.row();
  });
  if (items.length % 2 === 1) kb.row();
  kb.text("➕ Nuevo", RC.newOne).text("📋 Por pagar", RC.pendingList);
  return {
    text: [
      "🔁 Tus gastos recurrentes",
      ...lines,
      "",
      "Toca uno para pausarlo, editarlo o eliminarlo.",
    ].join("\n"),
    keyboard: kb,
  };
}

export const noPendingText = "✅ No tienes pagos recurrentes pendientes.";

export function recurringErrorText(e: RecurringError): string {
  switch (e) {
    case "description":
      return "❌ La descripción debe tener entre 1 y 80 caracteres.";
    case "amount":
      return "❌ El monto debe ser mayor que 0.";
    case "auto_variable":
      return "❌ Un recurrente de monto variable no puede registrarse solo: te pido el monto cada vez.";
    case "remind":
      return "❌ El aviso previo va de 0 a 7 días. Ejemplo: aviso=2";
    case "day":
    case "weekday":
    case "month":
      return "❌ Revisa el día. Ejemplos: dia=5, dia=ultimo, dias=15,ultimo, dia=lunes, fecha=15/01";
    case "end_date":
      return "❌ La fecha final (hasta=) debe ser posterior a la inicial.";
    case "category":
      return "❌ Esa categoría ya no está en tu lista. Revisa /categorias.";
    case "method":
      return "❌ Ese método de pago ya no está en tu lista. Revisa /metodos.";
    case "limit":
      return "❌ Llegaste al máximo de 50 recurrentes activos. Pausa o elimina alguno.";
    case "not_found":
      return "Ese recurrente ya no existe.";
  }
}

export const RECURRING_EXAMPLE = "/recurrente 20 usd internet zelle mensual dia=5";

export function recurringParseErrorText(e: RecurringParseError): string {
  const ex = `Ejemplo: ${RECURRING_EXAMPLE}`;
  switch (e.kind) {
    case "missing_frequency":
      return `❌ Indica la frecuencia: mensual, quincenal, semanal o anual. ${ex}`;
    case "duplicate_frequency":
      return `❌ Usa una sola frecuencia: mensual, quincenal, semanal o anual. ${ex}`;
    case "unsupported":
      return `❌ ${e.token} no aplica a un recurrente. Para la fecha de inicio usa desde=01/01. ${ex}`;
    case "day":
      return {
        monthly: "❌ Día inválido. Usa dia=5 (1 a 31) o dia=ultimo.",
        semimonthly: "❌ Días inválidos. Usa dos días distintos: dias=15,ultimo o dias=1,15.",
        weekly: "❌ Día inválido. Usa dia=lunes, dia=martes… dia=domingo.",
        yearly: "❌ Fecha inválida. Usa fecha=15/01 (día/mes).",
      }[e.frequency];
    case "remind":
      return "❌ El aviso previo va de 0 a 7 días. Ejemplo: aviso=2";
    case "start_date":
      return `❌ Fecha inválida “${e.input}”. Ejemplos: desde=01/01, desde=2027-01-01.`;
    case "end_date":
      return `❌ Fecha final inválida “${e.input}”: debe ser una fecha posterior al inicio. Ejemplo: hasta=31/12/2027`;
    case "auto_variable":
      return "❌ Un recurrente de monto variable no puede registrarse solo (auto): te pido el monto cada vez.";
    default:
      return parseErrorMessage(e).replace(/Ejemplo: .*$/, ex);
  }
}

// ---------- wizard (`/recurrente` without text)

export const msgWizard = {
  askDescription: "🔁 Nuevo gasto recurrente. ¿Cómo se llama? Ejemplo: Internet, Alquiler, Netflix",
  askAmount: (d: string) =>
    `🔁 ${d}. ¿Cuánto es? Escribe el monto con su moneda: 20 usd o 1.500 bs.\nSi cambia cada vez (luz, agua), toca Variable.`,
  askCurrency: "¿En qué moneda?",
  askCategory: "¿Qué categoría?",
  askMethod: "¿Con qué pagas?",
  askFrequency: "¿Cada cuánto?",
  askDay: {
    monthly: "¿Qué día del mes? Escribe un número del 1 al 31, o toca Último día.",
    semimonthly: "¿Qué días del mes? Toca una opción o escribe dos días, por ejemplo: 5,20",
    weekly: "¿Qué día de la semana?",
    yearly: "¿Qué día del año? Escribe día/mes, por ejemplo: 15/01",
  },
  askMode: "¿Qué hago en cada fecha?",
  askRemind: "¿Cuándo te aviso?",
  invalidDescription: "❌ Escribe un nombre corto (máximo 80 caracteres). Ejemplo: Internet",
  invalidAmount: "❌ No entendí el monto. Ejemplo: 20 usd o 1.500 bs",
  invalidDay: "❌ No entendí el día. Toca una opción o escríbelo de nuevo.",
  useButtons: "Elige una opción con los botones o escribe /cancelar.",
  expired: "⌛ Eso ya no está en curso. Usa /recurrente de nuevo.",
  cancelled: "❌ Listo, no guardé nada.",
  saved: "✅ Recurrente guardado.",
  updated: "✅ Recurrente actualizado.",
  editPrompt:
    "✏️ Copia la línea de abajo, cámbiala y envíamela. Para dejarlo igual, escribe /cancelar.",
} as const;

const wz = (step: string, value: string) => `${RC.wizard}${step}:${value}`;

export const wizardKeyboards = {
  amount: () =>
    new InlineKeyboard()
      .text("🔀 Variable en $", wz("v", "USD"))
      .text("🔀 Variable en Bs.", wz("v", "VES"))
      .row()
      .text("❌ Cancelar", RC.wizardCancel),
  currency: () =>
    new InlineKeyboard()
      .text("💵 Dólares (USD)", wz("cur", "USD"))
      .text("🇻🇪 Bolívares (Bs.)", wz("cur", "VES")),
  catalog: (entries: readonly CatalogEntry[], step: "c" | "m") => {
    const kb = new InlineKeyboard();
    entries.forEach((e, i) => {
      kb.text(e.name, wz(step, e.code));
      if (i % 2 === 1) kb.row();
    });
    if (entries.length % 2 === 1) kb.row();
    return kb.text("❌ Cancelar", RC.wizardCancel);
  },
  frequency: () =>
    new InlineKeyboard()
      .text("Mensual", wz("f", "monthly"))
      .text("Quincenal", wz("f", "semimonthly"))
      .row()
      .text("Semanal", wz("f", "weekly"))
      .text("Anual", wz("f", "yearly"))
      .row()
      .text("❌ Cancelar", RC.wizardCancel),
  day: (frequency: ParsedRecurring["frequency"]) => {
    const kb = new InlineKeyboard();
    if (frequency === "monthly") kb.text("Último día", wz("d", "ultimo")).row();
    if (frequency === "semimonthly")
      kb.text("15 y último", wz("d", "15,ultimo")).text("1 y 15", wz("d", "1,15")).row();
    if (frequency === "weekly") {
      WEEKDAYS.forEach((w, i) => {
        kb.text(w, wz("d", String(i + 1)));
        if (i % 4 === 3) kb.row();
      });
      kb.row();
    }
    return kb.text("❌ Cancelar", RC.wizardCancel);
  },
  mode: () =>
    new InlineKeyboard()
      .text("🔔 Pedir confirmación", wz("o", "confirm"))
      .row()
      .text("⚡ Registrar solo", wz("o", "auto"))
      .row()
      .text("❌ Cancelar", RC.wizardCancel),
  remind: () =>
    new InlineKeyboard()
      .text("El mismo día", wz("r", "0"))
      .text("1 día antes", wz("r", "1"))
      .row()
      .text("2 días antes", wz("r", "2"))
      .text("3 días antes", wz("r", "3"))
      .row()
      .text("❌ Cancelar", RC.wizardCancel),
  confirm: () =>
    new InlineKeyboard().text("✅ Guardar", RC.wizardSave).text("❌ Cancelar", RC.wizardCancel),
};
