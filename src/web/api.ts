import type { Api } from "grammy";
import { InlineKeyboard } from "grammy";
import { changePasswordFromWeb } from "../app/auth/change-password";
import { completePasswordReset, requestPasswordReset } from "../app/auth/recover";
import { logoutEverywhere } from "../app/auth/session";
import { getWebSession, webLogin, webLogout } from "../app/auth/web-session";
import { loadCatalog } from "../app/catalog/user-catalog";
import type { AppDeps } from "../app/deps";
import { dashboard, exportFilteredCsv, searchExpenses } from "../app/expenses/search-expenses";
import { currentRate } from "../app/rates/set-rate";
import { passwordErrorMessage } from "../bot/format";
import { maskIdentifier, parseIdentifier, userIdentifiers } from "../domain/credentials";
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

/** Sends Telegram messages to the account's linked chat (the bot's API). */
export type Notifier = Pick<Api, "sendMessage">;

const FORGOT_SENT =
  "Si la cuenta existe, te enviamos un enlace por Telegram (al chat del bot). Vence en 15 minutos.";
const PASSWORD_CHANGED_NOTICE =
  "🔐 Tu clave se cambió desde la web. Cerré todas tus sesiones; en el bot vuelve a entrar con /login.\n" +
  "Si no fuiste tú, usa /recuperar ahora.";

async function notify(notifier: Notifier, chatId: number, text: string, url?: string) {
  try {
    await notifier.sendMessage(
      chatId,
      text,
      url ? { reply_markup: new InlineKeyboard().url("🔑 Elegir clave nueva", url) } : {},
    );
  } catch (e) {
    // e.g. the user blocked the bot. Never log the text: it may hold a reset link.
    log.warn("web_notify_failed", { error: e });
  }
}

async function forgot(request: Request, deps: AppDeps, notifier: Notifier): Promise<Response> {
  const body = await readJson(request);
  const id = parseIdentifier(typeof body?.identifier === "string" ? body.identifier : "");
  if (!id.ok) return fail(400, "Escribe tu email o teléfono. Ejemplo: tu@correo.com");
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const r = await requestPasswordReset(deps, { identifier: id.value, ip });
  if (!r.ok) return fail(429, "Demasiados intentos, espera 15 minutos.");
  if (r.value) {
    const link = `${new URL(request.url).origin}/web/#reset=${r.value.token}`;
    await notify(
      notifier,
      r.value.telegramUserId,
      "🔑 Pediste cambiar tu clave en la web. Toca el botón para elegir una nueva (vence en 15 minutos).\n" +
        "Si no fuiste tú, ignora este mensaje: tu clave actual sigue funcionando.",
      link,
    );
  }
  return json({ ok: true, message: FORGOT_SENT });
}

async function reset(request: Request, deps: AppDeps, notifier: Notifier): Promise<Response> {
  const body = await readJson(request);
  const token = typeof body?.token === "string" ? body.token : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const r = await completePasswordReset(deps, { token, password });
  if (!r.ok) {
    return r.error.kind === "password"
      ? fail(400, passwordErrorMessage(r.error.error))
      : fail(400, "El enlace venció o ya se usó. Pide uno nuevo en “¿Olvidaste tu clave?”.");
  }
  await notify(notifier, r.value.telegramUserId, PASSWORD_CHANGED_NOTICE);
  return json({ ok: true });
}

async function changePassword(
  request: Request,
  deps: AppDeps,
  notifier: Notifier,
  userId: number,
): Promise<Response> {
  const body = await readJson(request);
  const current = typeof body?.current === "string" ? body.current : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const r = await changePasswordFromWeb(deps, { userId, current, password });
  if (!r.ok) {
    switch (r.error.kind) {
      case "locked":
        return fail(429, "Demasiados intentos, espera 15 minutos.");
      case "invalid_password":
        return fail(400, "La clave actual no es correcta.");
      case "same_password":
        return fail(400, "La nueva clave debe ser distinta de la actual.");
      case "password":
        return fail(400, passwordErrorMessage(r.error.error));
    }
  }
  await notify(notifier, r.value.telegramUserId, PASSWORD_CHANGED_NOTICE);
  const maxAge = Math.floor((r.value.expiresAt.getTime() - deps.now().getTime()) / 1000);
  const res = json({ ok: true });
  res.headers.set("set-cookie", sessionCookie(r.value.token, maxAge));
  return res;
}

export async function handleWebApi(
  request: Request,
  deps: AppDeps,
  notifier: Notifier,
): Promise<Response> {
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
    if (route === "POST /api/web/forgot") return await forgot(request, deps, notifier);
    if (route === "POST /api/web/reset") return await reset(request, deps, notifier);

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
        const [id] = user ? userIdentifiers(user) : [];
        return json({ user: { identifier: id ? maskIdentifier(id) : "" } });
      }
      case "POST /api/web/password":
        return await changePassword(request, deps, notifier, userId);
      case "POST /api/web/logout-all": {
        const user = await deps.users.findById(userId);
        if (user) await logoutEverywhere(deps, user);
        const res = json({ ok: true });
        res.headers.set("set-cookie", sessionCookie("", 0));
        return res;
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
