import type { Api } from "grammy";
import { InlineKeyboard } from "grammy";
import { changePasswordFromWeb } from "../app/auth/change-password";
import { setFullName } from "../app/auth/profile";
import { completePasswordReset, requestPasswordReset } from "../app/auth/recover";
import { logoutEverywhere } from "../app/auth/session";
import { redeemWebLoginLink } from "../app/auth/web-link";
import { getWebSession, webLogin, webLogout } from "../app/auth/web-session";
import { webLoginNotice } from "../bot/web-login-notice";
import { budgetStatus, removeBudget, setBudget } from "../app/budgets/budgets";
import { loadCatalog } from "../app/catalog/user-catalog";
import type { AppDeps } from "../app/deps";
import { dashboard, exportFilteredCsv, searchExpenses } from "../app/expenses/search-expenses";
import { suggestedRate } from "../app/rates/set-rate";
import { passwordErrorMessage } from "../bot/format";
import { maskIdentifier, parseIdentifier, userIdentifiers } from "../domain/credentials";
import { budgetPercent, MAX_BUDGET_CENTS, parseBudgetAmount } from "../domain/budget";
import { byCode, byName } from "../domain/catalog";
import { currentMonth, todayCaracas } from "../domain/dates";
import { parseExpenseFilter, type FilterError } from "../domain/expense-filter";
import { MAX_FULL_NAME } from "../domain/full-name";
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

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `GET /api/web/budgets?month=YYYY-MM` — the month's budgets with spending (PLAN 6.3). */
async function listBudgets(url: URL, deps: AppDeps, userId: number): Promise<Response> {
  const month = url.searchParams.get("month") || currentMonth(deps.now());
  if (!MONTH_RE.test(month)) return fail(400, "Mes inválido. Usa AAAA-MM.");
  const [lines, catalog] = await Promise.all([
    budgetStatus(deps, userId, month),
    loadCatalog(deps.catalog, userId),
  ]);
  return json({
    month,
    budgets: lines.map((l) => ({
      ...l,
      code: byName(catalog.categories, l.category)?.code ?? null,
      percent: budgetPercent(l.spentCents, l.limitCents),
    })),
  });
}

/**
 * `POST /api/web/budgets` `{ category: <code>, amount: "300" }` sets it; amount 0 removes it.
 * `{ name, amount: "0" }` removes the budget of a category that no longer exists.
 */
async function saveBudget(request: Request, deps: AppDeps, userId: number): Promise<Response> {
  const body = await readJson(request);
  if (!body) return fail(400, "Datos inválidos.");
  const amount = parseBudgetAmount(typeof body.amount === "string" ? body.amount : "");
  if (!amount.ok) {
    return fail(
      400,
      amount.error === "usd_only"
        ? "Los presupuestos van en dólares."
        : "Monto inválido. Ejemplo: 300 (0 para quitarlo).",
    );
  }
  if (amount.value > MAX_BUDGET_CENTS) return fail(400, "Monto demasiado alto.");
  const catalog = await loadCatalog(deps.catalog, userId);
  const category = byCode(
    catalog.categories,
    typeof body.category === "string" ? body.category : "",
  );
  const name = category?.name ?? (typeof body.name === "string" ? body.name.slice(0, 80) : "");
  if (!name || (!category && amount.value > 0)) return fail(400, "Elige una categoría.");
  if (amount.value === 0) {
    const removed = await removeBudget(deps, userId, name);
    return removed ? json({ removed }) : fail(404, "No había presupuesto para esa categoría.");
  }
  await setBudget(deps, userId, name, amount.value);
  return json({ saved: name, amountCents: amount.value });
}

/** Tells the account owner on Telegram about a new web login (PLAN 8.8.1). Never throws. */
async function noticeWebLogin(
  request: Request,
  deps: AppDeps,
  notifier: Notifier,
  userId: number,
): Promise<void> {
  try {
    const user = await deps.users.findById(userId);
    if (!user) return;
    const n = webLoginNotice(deps.now(), request.headers.get("user-agent"));
    await notifier.sendMessage(user.telegramUserId, n.text, { reply_markup: n.keyboard });
  } catch (e) {
    log.warn("web_login_notice_failed", { error: e });
  }
}

async function login(request: Request, deps: AppDeps, notifier: Notifier): Promise<Response> {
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
  await noticeWebLogin(request, deps, notifier, r.value.userId);
  const maxAge = Math.floor((r.value.expiresAt.getTime() - deps.now().getTime()) / 1000);
  const res = json({ ok: true });
  res.headers.set("set-cookie", sessionCookie(r.value.token, maxAge));
  return res;
}

/**
 * `POST /api/web/link-login` `{ token }`: the one-time dashboard link from the bot.
 * Replaces (and revokes) any session this browser already had.
 */
async function linkLogin(request: Request, deps: AppDeps, notifier: Notifier): Promise<Response> {
  const body = await readJson(request);
  const token = typeof body?.token === "string" ? body.token : "";
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const r = await redeemWebLoginLink(deps, { token, ip });
  if (!r.ok) {
    return r.error.kind === "locked"
      ? fail(429, "Demasiados intentos, espera 15 minutos.")
      : fail(401, LINK_EXPIRED);
  }
  await webLogout(deps, readCookie(request, SESSION_COOKIE));
  await noticeWebLogin(request, deps, notifier, r.value.userId);
  const maxAge = Math.floor((r.value.expiresAt.getTime() - deps.now().getTime()) / 1000);
  const res = json({ ok: true });
  res.headers.set("set-cookie", sessionCookie(r.value.token, maxAge));
  return res;
}

const LINK_EXPIRED =
  "El enlace venció o ya se usó. Pide uno nuevo en el bot (⚙️ Más → 🖥 Abrir el dashboard) o entra con tu clave.";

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

/** `POST /api/web/profile` `{ fullName: "María Pérez" }`; `""` or `null` removes the name. */
async function saveProfile(request: Request, deps: AppDeps, userId: number): Promise<Response> {
  const body = await readJson(request);
  const raw = body?.fullName;
  if (!body || (raw !== null && typeof raw !== "string")) return fail(400, "Datos inválidos.");
  const r = await setFullName(deps, userId, raw === null || raw.trim() === "" ? null : raw);
  if (!r.ok) {
    if (r.error === "not_found") return fail(401, "Inicia sesión.");
    return fail(
      400,
      r.error === "length"
        ? `El nombre debe tener entre 2 y ${String(MAX_FULL_NAME)} caracteres.`
        : "Usa solo letras y espacios (también acentos, ñ, apóstrofo, guion y punto).",
    );
  }
  return json({ fullName: r.value });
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
    if (route === "POST /api/web/login") return await login(request, deps, notifier);
    if (route === "POST /api/web/forgot") return await forgot(request, deps, notifier);
    if (route === "POST /api/web/reset") return await reset(request, deps, notifier);
    if (route === "POST /api/web/link-login") return await linkLogin(request, deps, notifier);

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
        return json({
          user: { identifier: id ? maskIdentifier(id) : "", fullName: user?.fullName ?? null },
        });
      }
      case "POST /api/web/profile":
        return await saveProfile(request, deps, userId);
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
          suggestedRate(deps, userId, today),
          deps.expenses.usedNames(userId),
        ]);
        return json({
          ...catalogPayload(catalog),
          used,
          today,
          rate,
        });
      }
      case "POST /api/web/expenses":
        return await createExpense(request, deps, userId);
      case "GET /api/web/budgets":
        return await listBudgets(url, deps, userId);
      case "POST /api/web/budgets":
        return await saveBudget(request, deps, userId);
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
