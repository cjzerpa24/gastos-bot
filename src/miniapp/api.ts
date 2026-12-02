import { getActiveSession, type ActiveSession } from "../app/auth/session";
import type { AppDeps } from "../app/deps";
import { monthlySummary } from "../app/expenses/monthly-summary";
import { currentRate } from "../app/rates/set-rate";
import { loadCatalog } from "../app/catalog/user-catalog";
import { currentMonth, monthLabel, monthRange, parseMonthArg, todayCaracas } from "../domain/dates";
import { catalogPayload, createExpense, fail, json } from "../http/common";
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
        return await createExpense(request, deps, session.userId);
      default:
        return fail(404, "No encontrado.");
    }
  } catch (e) {
    log.error("api_error", { route, error: e });
    return fail(500, "Error inesperado. Intenta de nuevo.");
  }
}
