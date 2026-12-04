import { loadCatalog } from "../app/catalog/user-catalog";
import type { AppDeps } from "../app/deps";
import { recurringOverview } from "../app/recurring/overview";
import {
  createRecurring,
  deleteRecurring,
  payOccurrence,
  setRecurringPaused,
  skipOccurrence,
  updateRecurring,
  type PayError,
  type RecurringError,
  type RecurringInput,
} from "../app/recurring/recurring";
import { byCode } from "../domain/catalog";
import { todayCaracas } from "../domain/dates";
import { parseAmount } from "../domain/parse-amount";
import { FREQUENCIES, type Frequency } from "../domain/recurrence";
import { json, readJson } from "../http/common";

/**
 * Web API for recurring expenses (PLAN 9.2.8), under /api/web/recurring*. Errors carry a
 * `code` the page translates (ES/EN), plus the Spanish text as `error`.
 */

const ERRORS: Record<RecurringError | PayError["kind"] | "invalid", string> = {
  invalid: "Datos inválidos.",
  description: "La descripción debe tener entre 1 y 80 caracteres.",
  amount: "Monto inválido. Ejemplo: 25,50",
  auto_variable: "Un recurrente de monto variable no puede registrarse solo.",
  remind: "El aviso previo va de 0 a 7 días.",
  day: "Revisa el día.",
  weekday: "Revisa el día de la semana.",
  month: "Revisa el mes.",
  end_date: "La fecha final debe ser posterior a la inicial.",
  category: "Esa categoría ya no está en tu lista.",
  method: "Ese método de pago ya no está en tu lista.",
  limit: "Llegaste al máximo de 50 recurrentes activos.",
  not_found: "Ese recurrente o pago ya no existe.",
  resolved: "Ese pago ya estaba resuelto.",
  amount_required: "Indica el monto: este recurrente tiene monto variable.",
  catalog: "La categoría o el método de este recurrente ya no está en tu lista. Edítalo.",
  no_rate: "No tengo tasa para esa fecha. Cárgala en el bot con /tasa.",
};

const fail = (status: number, code: keyof typeof ERRORS) =>
  json({ error: ERRORS[code], code }, status);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const intOrNull = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);

/** Body → use-case input; null when a field has the wrong type. */
async function readTemplate(
  deps: AppDeps,
  userId: number,
  b: Record<string, unknown>,
): Promise<RecurringInput | null> {
  const { description, category, paymentMethod, currency, amount, variable, frequency, mode } = b;
  if (
    typeof description !== "string" ||
    typeof category !== "string" ||
    typeof paymentMethod !== "string" ||
    (currency !== "USD" && currency !== "VES") ||
    !FREQUENCIES.includes(frequency as Frequency) ||
    (mode !== "confirm" && mode !== "auto") ||
    typeof b.startDate !== "string" ||
    !ISO_DATE.test(b.startDate) ||
    (b.endDate !== null &&
      b.endDate !== undefined &&
      b.endDate !== "" &&
      (typeof b.endDate !== "string" || !ISO_DATE.test(b.endDate)))
  )
    return null;
  let amountCents: number | null = null;
  if (variable !== true) {
    const a = typeof amount === "string" ? parseAmount(amount) : null;
    if (!a?.ok) return null;
    amountCents = a.value;
  }
  // The page sends catalog codes (its selects); templates store names.
  const catalog = await loadCatalog(deps.catalog, userId);
  const cat = byCode(catalog.categories, category);
  const met = byCode(catalog.methods, paymentMethod);
  const endDate = typeof b.endDate === "string" && b.endDate ? b.endDate : null;
  return {
    description,
    category: cat?.name ?? "",
    paymentMethod: met?.name ?? "",
    currency,
    amountCents,
    frequency: frequency as Frequency,
    dayOfMonth: intOrNull(b.dayOfMonth),
    secondDayOfMonth: intOrNull(b.secondDayOfMonth),
    weekday: intOrNull(b.weekday),
    monthOfYear: intOrNull(b.monthOfYear),
    mode,
    remindDaysBefore: intOrNull(b.remindDaysBefore) ?? 0,
    startDate: b.startDate,
    endDate,
  };
}

async function save(request: Request, deps: AppDeps, userId: number): Promise<Response> {
  const body = await readJson(request);
  if (!body) return fail(400, "invalid");
  const id = body.id === undefined || body.id === null ? null : intOrNull(body.id);
  if (body.id !== undefined && body.id !== null && id === null) return fail(400, "invalid");
  const input = await readTemplate(deps, userId, body);
  if (!input) return fail(400, "invalid");
  if (!input.category) return fail(400, "category");
  if (!input.paymentMethod) return fail(400, "method");
  const r =
    id === null
      ? await createRecurring(deps, userId, input)
      : await updateRecurring(deps, userId, id, input);
  if (!r.ok) return fail(r.error === "not_found" ? 404 : 400, r.error);
  return json(r.value);
}

async function pay(request: Request, deps: AppDeps, userId: number): Promise<Response> {
  const body = await readJson(request);
  const id = intOrNull(body?.occurrenceId);
  if (!body || id === null) return fail(400, "invalid");
  let amountCents: number | undefined;
  if (typeof body.amount === "string" && body.amount.trim()) {
    const a = parseAmount(body.amount);
    if (!a.ok) return fail(400, "amount");
    amountCents = a.value;
  }
  let spentOn: string | undefined;
  if (typeof body.spentOn === "string" && body.spentOn) {
    if (!ISO_DATE.test(body.spentOn) || body.spentOn > todayCaracas(deps.now()))
      return fail(400, "invalid");
    spentOn = body.spentOn;
  }
  const r = await payOccurrence(deps, userId, id, {
    ...(amountCents !== undefined ? { amountCents } : {}),
    ...(spentOn ? { spentOn } : {}),
  });
  if (!r.ok) return fail(r.error.kind === "not_found" ? 404 : 409, r.error.kind);
  return json({ expense: r.value.expense, budgetAlertInfo: r.value.budgetAlert });
}

/** Routes under /api/web/recurring (after the web session check). Null: not ours. */
export async function handleRecurringApi(
  route: string,
  request: Request,
  deps: AppDeps,
  userId: number,
): Promise<Response | null> {
  switch (route) {
    case "GET /api/web/recurring":
      return json(await recurringOverview(deps, userId));
    case "POST /api/web/recurring":
      return save(request, deps, userId);
    case "POST /api/web/recurring/pause": {
      const body = await readJson(request);
      const id = intOrNull(body?.id);
      if (id === null || typeof body?.paused !== "boolean") return fail(400, "invalid");
      const r = await setRecurringPaused(deps, userId, id, body.paused);
      if (!r.ok) return fail(r.error === "not_found" ? 404 : 400, r.error);
      return json({ recurring: r.value });
    }
    case "POST /api/web/recurring/delete": {
      const id = intOrNull((await readJson(request))?.id);
      if (id === null) return fail(400, "invalid");
      return (await deleteRecurring(deps, userId, id))
        ? json({ ok: true })
        : fail(404, "not_found");
    }
    case "POST /api/web/recurring/pay":
      return pay(request, deps, userId);
    case "POST /api/web/recurring/skip": {
      const id = intOrNull((await readJson(request))?.occurrenceId);
      if (id === null) return fail(400, "invalid");
      const r = await skipOccurrence(deps, userId, id);
      if (!r.ok) return fail(r.error === "not_found" ? 404 : 409, r.error);
      return json({ ok: true });
    }
    default:
      return null;
  }
}
