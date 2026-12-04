import type { AppDeps } from "../app/deps";
import { loadCatalog } from "../app/catalog/user-catalog";
import { registerExpense } from "../app/expenses/register-expense";
import { budgetAlertMessage } from "../domain/budget";
import { byCode, STATUSES, type Catalog, type Status } from "../domain/catalog";
import { parseDate, todayCaracas } from "../domain/dates";
import { parseAmount, parseRate } from "../domain/parse-amount";
import { MAX_DESCRIPTION, MAX_NOTE } from "../domain/parse-expense";

/** JSON helpers and expense creation shared by the Mini App and web APIs. */

export const MAX_BODY_BYTES = 4096;

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export const fail = (status: number, error: string) => json({ error }, status);

export function catalogPayload(catalog: Catalog) {
  return {
    categories: catalog.categories.map((c) => ({ code: c.code, name: c.name })),
    methods: catalog.methods.map((m) => ({ code: m.code, name: m.name })),
    statuses: STATUSES,
  };
}

interface ExpenseBody {
  amount?: unknown;
  currency?: unknown;
  rate?: unknown;
  date?: unknown;
  description?: unknown;
  category?: unknown;
  method?: unknown;
  status?: unknown;
  note?: unknown;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export async function createExpense(request: Request, deps: AppDeps, userId: number) {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES)
    return fail(413, "Solicitud muy grande.");
  let body: ExpenseBody;
  try {
    body = JSON.parse(text) as ExpenseBody;
  } catch {
    return fail(400, "JSON inválido.");
  }

  const amount = parseAmount(str(body.amount));
  if (!amount.ok) return fail(400, "Monto inválido. Ejemplo: 25,50");
  const currency = body.currency === "USD" || body.currency === "VES" ? body.currency : null;
  if (!currency) return fail(400, "Moneda inválida: usa USD o VES.");
  let rateMilli: number | null = null;
  if (str(body.rate)) {
    const r = parseRate(str(body.rate));
    if (!r.ok) return fail(400, "Tasa inválida. Ejemplo: 305,50");
    rateMilli = r.value;
  }
  const now = deps.now();
  let spentOn = todayCaracas(now);
  if (str(body.date)) {
    const d = parseDate(str(body.date), now);
    if (!d.ok) return fail(400, "Fecha inválida.");
    spentOn = d.value;
  }
  const description = str(body.description);
  if (!description || description.length > MAX_DESCRIPTION) {
    return fail(400, "La descripción es obligatoria (máximo 200 caracteres).");
  }
  const catalog = await loadCatalog(deps.catalog, userId);
  const category = byCode(catalog.categories, str(body.category));
  if (!category) return fail(400, "Elige una categoría.");
  const method = byCode(catalog.methods, str(body.method));
  if (!method) return fail(400, "Elige un método de pago.");
  const status = (str(body.status) || "Pagado") as Status;
  if (!STATUSES.includes(status)) return fail(400, "Estado inválido.");
  const note = str(body.note).slice(0, MAX_NOTE) || null;

  const r = await registerExpense(deps, userId, {
    amountCents: amount.value,
    currency,
    rateMilli,
    spentOn,
    category,
    method,
    status,
    description,
    note,
  });
  if (!r.ok) return fail(400, `No tengo tasa para ${spentOn}. Indica la tasa.`);
  const { expense, rate, budgetAlert } = r.value;
  return json(
    {
      expense,
      rate,
      budgetAlert: budgetAlert ? budgetAlertMessage(budgetAlert) : null,
      // Structured copy so the web page can show it in the viewer's language.
      budgetAlertInfo: budgetAlert,
    },
    201,
  );
}

/** The JSON object of a request body, or null (too large, invalid, or not an object). */
export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return null;
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
