import { getWebSession, webLogin, webLogout } from "../app/auth/web-session";
import { loadCatalog } from "../app/catalog/user-catalog";
import type { AppDeps } from "../app/deps";
import { dashboard, exportFilteredCsv, searchExpenses } from "../app/expenses/search-expenses";
import { currentRate } from "../app/rates/set-rate";
import { maskIdentifier, parseIdentifier, type Identifier } from "../domain/credentials";
import { todayCaracas } from "../domain/dates";
import { parseExpenseFilter, type FilterError } from "../domain/expense-filter";
import { catalogPayload, createExpense, fail, json, MAX_BODY_BYTES } from "../http/common";
import { log } from "../log";

/**
 * Web dashboard JSON API (PLAN Fase 7), under /api/web/*. Auth is a `__Host-` cookie holding a
 * random token (SHA-256 stored). POSTs must be same-origin JSON (CSRF).
 */

export const SESSION_COOKIE = "__Host-gb_session";

function readCookie(request: Request, name: string): string {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return "";
}

function sessionCookie(token: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${String(maxAgeSeconds)}`;
}

const FILTER_ERRORS: Record<FilterError, string> = {
  date: "Fecha inválida. Usa AAAA-MM-DD.",
  range: "Rango de fechas inválido (desde ≤ hasta, máximo 366 días).",
  status: "Estado inválido.",
  amount: "Monto inválido. Ejemplo: 25,50",
  text: "Filtro demasiado largo.",
};

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return null;
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function login(request: Request, deps: AppDeps): Promise<Response> {
  const body = await readJson(request);
  const rawId = typeof body?.identifier === "string" ? body.identifier : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const id = parseIdentifier(rawId);
  if (!id.ok || !password || password.length > 128) {
    return fail(400, "Escribe tu email o teléfono y tu clave.");
  }
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const r = await webLogin(deps, { identifier: id.value, password, ip });
  if (!r.ok) {
    return r.error.kind === "locked"
      ? fail(429, "Demasiados intentos, espera 15 minutos.")
      : fail(401, "Email/teléfono o clave incorrectos.");
  }
  const maxAge = Math.floor((r.value.expiresAt.getTime() - deps.now().getTime()) / 1000);
  const res = json({ ok: true });
  res.headers.set("set-cookie", sessionCookie(r.value.token, maxAge));
  return res;
}

function identifierOf(user: { email: string | null; phone: string | null }): Identifier | null {
  if (user.email) return { kind: "email", value: user.email };
  if (user.phone) return { kind: "phone", value: user.phone };
  return null;
}

export async function handleWebApi(request: Request, deps: AppDeps): Promise<Response> {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname}`;
  try {
    if (request.method !== "GET") {
      // CSRF: SameSite=Strict already blocks cross-site cookies; also require same-origin JSON.
      if (request.headers.get("origin") !== url.origin) return fail(403, "Origen no permitido.");
      if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) {
        return fail(415, "Se espera JSON.");
      }
    }
    if (route === "POST /api/web/login") return await login(request, deps);

    const token = readCookie(request, SESSION_COOKIE);
    if (route === "POST /api/web/logout") {
      await webLogout(deps, token);
      const res = json({ ok: true });
      res.headers.set("set-cookie", sessionCookie("", 0));
      return res;
    }

    const session = await getWebSession(deps, token);
    if (!session) return fail(401, "Inicia sesión.");
    const userId = session.userId;
    const today = todayCaracas(deps.now());

    switch (route) {
      case "GET /api/web/me": {
        const user = await deps.users.findById(userId);
        const id = user ? identifierOf(user) : null;
        return json({ user: { identifier: id ? maskIdentifier(id) : "" } });
      }
      case "GET /api/web/catalog": {
        const [catalog, rate, used] = await Promise.all([
          loadCatalog(deps.catalog, userId),
          currentRate(deps.rates, userId, today),
          deps.expenses.usedNames(userId),
        ]);
        return json({
          ...catalogPayload(catalog),
          used,
          today,
          rate: rate ? { rateMilli: rate.rateMilli, rateDate: rate.rateDate } : null,
        });
      }
      case "POST /api/web/expenses":
        return await createExpense(request, deps, userId);
    }

    const filter = parseExpenseFilter(url.searchParams, today);
    if (!filter.ok) return fail(400, FILTER_ERRORS[filter.error]);
    switch (route) {
      case "GET /api/web/dashboard":
        return json(await dashboard(deps, userId, filter.value.from, filter.value.to));
      case "GET /api/web/expenses": {
        const page = Number(url.searchParams.get("page") ?? "1");
        const size = Number(url.searchParams.get("pageSize") ?? "0");
        return json(await searchExpenses(deps, userId, filter.value, page, size || undefined));
      }
      case "GET /api/web/export.csv": {
        const csv = await exportFilteredCsv(deps, userId, filter.value);
        return new Response(csv.bytes, {
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": `attachment; filename="${csv.filename}"`,
            "cache-control": "no-store",
          },
        });
      }
      default:
        return fail(404, "No encontrado.");
    }
  } catch (e) {
    log.error("web_api_error", { route, error: e });
    return fail(500, "Error inesperado. Intenta de nuevo.");
  }
}
