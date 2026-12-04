import { getActiveSession, type ActiveSession } from "../app/auth/session";
import type { AppDeps } from "../app/deps";
import { monthlySummary } from "../app/expenses/monthly-summary";
import { suggestedRate } from "../app/rates/set-rate";
import { loadCatalog } from "../app/catalog/user-catalog";
import { currentMonth, monthLabel, monthRange, parseMonthArg, todayCaracas } from "../domain/dates";
import { recurringOverview } from "../app/recurring/overview";
import { payOccurrence } from "../app/recurring/recurring";
import { budgetAlertMessage } from "../domain/budget";
import { parseAmount } from "../domain/parse-amount";
import { catalogPayload, createExpense, fail, json, readJson } from "../http/common";
import { log } from "../log";
import { validateInitData } from "./init-data";

/** Mini App JSON API. Every endpoint requires valid initData AND an active bot session. */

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

const PAY_ERRORS: Record<string, string> = {
  not_found: "Ese pago ya no existe.",
  resolved: "Ese pago ya estaba resuelto.",
  amount_required: "Indica el monto: este recurrente tiene monto variable.",
  amount: "Monto inválido. Ejemplo: 25,50",
  catalog:
    "La categoría o el método de este recurrente ya no está en tu lista. Págalo desde el bot.",
  no_rate: "No tengo tasa para hoy. Cárgala en el bot con /tasa.",
};

/** `POST /api/recurring/pay` `{ occurrenceId, amount? }`: ✅ Pagado from the Mini App. */
async function payFromMiniApp(request: Request, deps: AppDeps, userId: number): Promise<Response> {
  const body = await readJson(request);
  const id = body?.occurrenceId;
  if (typeof id !== "number" || !Number.isInteger(id)) return fail(400, "Datos inválidos.");
  let amountCents: number | undefined;
  if (typeof body?.amount === "string" && body.amount.trim()) {
    const a = parseAmount(body.amount);
    if (!a.ok) return fail(400, PAY_ERRORS.amount ?? "");
    amountCents = a.value;
  }
  const r = await payOccurrence(deps, userId, id, amountCents ? { amountCents } : {});
  if (!r.ok) return fail(r.error.kind === "not_found" ? 404 : 409, PAY_ERRORS[r.error.kind] ?? "");
  const { expense, budgetAlert } = r.value;
  return json({ expense, budgetAlert: budgetAlert ? budgetAlertMessage(budgetAlert) : null });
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
          suggestedRate(deps, session.userId, today),
          loadCatalog(deps.catalog, session.userId),
        ]);
        return json({
          ...catalogPayload(catalog),
          today,
          month: currentMonth(now),
          rate,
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
        return await createExpense(request, deps, session.userId);
      case "GET /api/recurring": {
        // PLAN 9.2.9: what is due and coming up; no editing here.
        const o = await recurringOverview(deps, session.userId);
        return json({ today: o.today, pending: o.pending, upcoming: o.upcoming });
      }
      case "POST /api/recurring/pay":
        return await payFromMiniApp(request, deps, session.userId);
      default:
        return fail(404, "No encontrado.");
    }
  } catch (e) {
    log.error("api_error", { route, error: e });
    return fail(500, "Error inesperado. Intenta de nuevo.");
  }
}
