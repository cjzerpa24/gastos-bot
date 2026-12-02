import { getActiveSession, type ActiveSession } from "../app/auth/session";
import type { AppDeps } from "../app/deps";
import { monthlySummary } from "../app/expenses/monthly-summary";
import { registerExpense } from "../app/expenses/register-expense";
import { currentRate } from "../app/rates/set-rate";
import { loadCatalog } from "../app/catalog/user-catalog";
import { byCode, STATUSES, type Catalog, type Status } from "../domain/catalog";
import {
  currentMonth,
  monthLabel,
  monthRange,
  parseDate,
  parseMonthArg,
  todayCaracas,
} from "../domain/dates";
import { parseAmount, parseRate } from "../domain/parse-amount";
import { MAX_DESCRIPTION, MAX_NOTE } from "../domain/parse-expense";
import { log } from "../log";
import { validateInitData } from "./init-data";

/** Mini App JSON API. Every endpoint requires valid initData AND an active bot session. */

const MAX_BODY_BYTES = 4096;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

const fail = (status: number, error: string) => json({ error }, status);

async function authenticate(
  request: Request,
  botToken: string,
  deps: AppDeps,
): Promise<ActiveSession | Response> {
  const header = request.headers.get("authorization") ?? "";
  const raw = header.startsWith("tma ") ? header.slice(4) : "";
  const init = await validateInitData(raw, botToken, deps.now());
  if (!init.ok) return fail(401, "Abre la app desde el bot de Telegram.");
  const session = await getActiveSession(deps, init.value.telegramUserId);
  if (!session) return fail(401, "Inicia sesión con /login en el bot.");
  return session;
}

function catalogPayload(catalog: Catalog) {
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

async function createExpense(request: Request, deps: AppDeps, session: ActiveSession) {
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
  const catalog = await loadCatalog(deps.catalog, session.userId);
  const category = byCode(catalog.categories, str(body.category));
  if (!category) return fail(400, "Elige una categoría.");
  const method = byCode(catalog.methods, str(body.method));
  if (!method) return fail(400, "Elige un método de pago.");
  const status = (str(body.status) || "Pagado") as Status;
  if (!STATUSES.includes(status)) return fail(400, "Estado inválido.");
  const note = str(body.note).slice(0, MAX_NOTE) || null;

  const r = await registerExpense(deps, session.userId, {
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
  return json({ expense: r.value.expense, rate: r.value.rate }, 201);
}

export async function handleApi(
  request: Request,
  botToken: string,
  deps: AppDeps,
): Promise<Response> {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname}`;
  try {
    const auth = await authenticate(request, botToken, deps);
    if (auth instanceof Response) return auth;
    const session = auth;
    const now = deps.now();

    switch (route) {
      case "GET /api/catalog": {
        const today = todayCaracas(now);
        const [rate, catalog] = await Promise.all([
          currentRate(deps.rates, session.userId, today),
          loadCatalog(deps.catalog, session.userId),
        ]);
        return json({
          ...catalogPayload(catalog),
          today,
          month: currentMonth(now),
          rate: rate ? { rateMilli: rate.rateMilli, rateDate: rate.rateDate } : null,
        });
      }
      case "GET /api/summary":
      case "GET /api/expenses": {
        const month = parseMonthArg(url.searchParams.get("month") ?? "", now);
        if (!month.ok) return fail(400, "Mes inválido. Usa AAAA-MM.");
        if (route === "GET /api/summary") {
          const r = await monthlySummary(deps, session.userId, month.value);
          return json({ ...r, label: monthLabel(month.value) });
        }
        const { start, end } = monthRange(month.value);
        const expenses = await deps.expenses.listBetween(session.userId, start, end);
        return json({ month: month.value, expenses: expenses.reverse() });
      }
      case "POST /api/expenses":
        return await createExpense(request, deps, session);
      default:
        return fail(404, "No encontrado.");
    }
  } catch (e) {
    log.error("api_error", { route, error: e });
    return fail(500, "Error inesperado. Intenta de nuevo.");
  }
}
