import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { msgWebLink } from "../../src/bot/commands/app";
import { MN } from "../../src/bot/menu";
import { msgWebLogin, WEB_LOGIN_NOT_ME } from "../../src/bot/web-login-notice";
import { makeHarness, registerViaBot, type ApiCall, type Harness } from "../bot-harness";
import { nextTgId } from "../helpers";

const now = new Date("2026-12-15T15:00:00Z");
const ORIGIN = "https://bot.example.com";

/** A browser-like client that keeps the session cookie. */
function client(h: Harness, ip = "203.0.113.7") {
  let cookie = "";
  async function call(
    path: string,
    init: { method?: string; body?: unknown; origin?: string | null } = {},
  ) {
    const headers: Record<string, string> = { "cf-connecting-ip": ip };
    if (init.body !== undefined) headers["content-type"] = "application/json";
    if (init.origin !== null) headers.origin = init.origin ?? ORIGIN;
    if (cookie) headers.cookie = cookie;
    const res = await h.worker.fetch(
      new Request(`${ORIGIN}${path}`, {
        method: init.method ?? (init.body === undefined ? "GET" : "POST"),
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      }),
      env,
    );
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0] ?? "";
    return res;
  }
  return { call, cookie: () => cookie, setCookie: (c: string) => (cookie = c) };
}

async function setup() {
  const h = makeHarness({ now: () => now });
  const tg = nextTgId();
  await registerViaBot(h, tg); // email user<tg>@example.com, password Gastos2026
  return { h, tg, email: `user${String(tg)}@example.com` };
}

async function loggedIn() {
  const s = await setup();
  const c = client(s.h);
  const r = await c.call("/api/web/login", {
    body: { identifier: s.email, password: "Gastos2026" },
  });
  expect(r.status).toBe(200);
  return { ...s, c };
}

describe("web login", () => {
  it("sets a secure HttpOnly cookie and /me works with it", async () => {
    const { h, email } = await setup();
    const c = client(h);
    expect((await c.call("/api/web/me")).status).toBe(401);
    const r = await c.call("/api/web/login", {
      body: { identifier: email, password: "Gastos2026" },
    });
    expect(r.status).toBe(200);
    const set = r.headers.get("set-cookie") ?? "";
    expect(set).toMatch(/^__Host-gb_session=[A-Za-z0-9_-]{43};/);
    for (const attr of ["Path=/", "HttpOnly", "Secure", "SameSite=Strict", "Max-Age="]) {
      expect(set).toContain(attr);
    }
    const me = await c.call("/api/web/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ user: { identifier: "u***@example.com", fullName: null } });

    const out = await c.call("/api/web/logout", { body: {} });
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await c.call("/api/web/me")).status).toBe(401);
  });

  it("rejects bad credentials, invalid identifiers and locks after 5 failures", async () => {
    const { h, email } = await setup();
    const c = client(h, "198.51.100.9");
    const bad = await c.call("/api/web/login", {
      body: { identifier: email, password: "Nope12345" },
    });
    expect(bad.status).toBe(401);
    expect(await bad.json()).toEqual({ error: "Email/teléfono o clave incorrectos." });
    expect(
      (await c.call("/api/web/login", { body: { identifier: "no-es-email", password: "x" } }))
        .status,
    ).toBe(400);
    for (let i = 0; i < 4; i++) {
      await c.call("/api/web/login", { body: { identifier: email, password: "Nope12345" } });
    }
    const locked = await c.call("/api/web/login", {
      body: { identifier: email, password: "Gastos2026" },
    });
    expect(locked.status).toBe(429);
  });

  it("blocks cross-site POSTs and non-JSON bodies (CSRF)", async () => {
    const { h, email } = await setup();
    const c = client(h);
    const body = { identifier: email, password: "Gastos2026" };
    expect((await c.call("/api/web/login", { body, origin: "https://evil.example" })).status).toBe(
      403,
    );
    expect((await c.call("/api/web/login", { body, origin: null })).status).toBe(403);
    const form = await h.worker.fetch(
      new Request(`${ORIGIN}/api/web/login`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
        body: "identifier=x&password=y",
      }),
      env,
    );
    expect(form.status).toBe(415);
  });

  it("a forged or bot-only session cookie is not accepted", async () => {
    const { h } = await setup(); // has a bot session, but no web login
    const c = client(h);
    c.setCookie("__Host-gb_session=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    expect((await c.call("/api/web/dashboard")).status).toBe(401);
    expect((await c.call("/api/web/expenses")).status).toBe(401);
  });
});

describe("web data", () => {
  async function seed(h: Harness, tg: number) {
    await h.text(tg, "/tasa 300 d=2026-12-01");
    await h.text(tg, "/g 10 usd almuerzo #comida @pm d=2026-12-01");
    await h.text(tg, "/g 3.000 bs taxi #transporte @pm d=2026-12-01"); // $10.00
    await h.text(tg, "/g 50 usd cena #comida @zelle d=2026-12-03 !pendiente");
    await h.text(tg, "/g 99 usd error #otros @zelle d=2026-12-03 !anulado");
    await h.text(tg, "/g 5 usd cafe #comida @cash d=2026-11-20");
  }

  it("catalog returns the user's lists and the names used in past expenses", async () => {
    const { h, tg, c } = await loggedIn();
    await h.text(tg, "/categorias agregar Mascotas");
    await seed(h, tg);
    const r = (await (await c.call("/api/web/catalog")).json()) as {
      categories: { name: string }[];
      statuses: string[];
      used: { categories: string[]; methods: string[] };
      today: string;
    };
    expect(r.categories.map((x) => x.name)).toContain("Mascotas");
    expect(r.statuses).toEqual(["Pagado", "Pendiente", "Parcial", "Anulado"]);
    expect(r.used.categories).toEqual(["Alimentación", "Otros", "Transporte / Vehículo"]);
    expect(r.today).toBe("2026-12-15");
  });

  it("dashboard aggregates the range by category, method and day", async () => {
    const { h, tg, c } = await loggedIn();
    await seed(h, tg);
    const r = await c.call("/api/web/dashboard?from=2026-12-01&to=2026-12-04");
    expect(r.status).toBe(200);
    const d = (await r.json()) as {
      summary: {
        totalUsdCents: number;
        count: number;
        byCategory: { name: string; usdCents: number }[];
        byMethod: { name: string; usdCents: number }[];
        voided: number;
      };
      series: { granularity: string; points: { key: string; usdCents: number }[] };
    };
    expect(d.summary.totalUsdCents).toBe(7000);
    expect(d.summary.count).toBe(3);
    expect(d.summary.voided).toBe(1);
    expect(d.summary.byCategory[0]).toMatchObject({ name: "Alimentación", usdCents: 6000 });
    expect(d.summary.byMethod.map((m) => m.name)).toEqual(["Zelle", "Pago Móvil"]);
    expect(d.series).toEqual({
      granularity: "day",
      points: [
        { key: "2026-12-01", usdCents: 2000 },
        { key: "2026-12-02", usdCents: 0 },
        { key: "2026-12-03", usdCents: 5000 },
        { key: "2026-12-04", usdCents: 0 },
      ],
    });
    expect((await c.call("/api/web/dashboard?from=2026-12-05&to=2026-12-01")).status).toBe(400);
  });

  it("lists expenses with every filter and pagination", async () => {
    const { h, tg, c } = await loggedIn();
    await seed(h, tg);
    type List = {
      expenses: { number: number; description: string }[];
      total: number;
      sumUsdCents: number;
      page: number;
      pageSize: number;
    };
    const list = async (qs: string) =>
      (await (await c.call(`/api/web/expenses?${qs}`)).json()) as List;

    const all = await list("from=2026-11-01&to=2026-12-31");
    expect(all.total).toBe(5);
    expect(all.sumUsdCents).toBe(7500); // voided excluded from the sum
    // Newest date first, then newest number first.
    expect(all.expenses.map((e) => e.description)).toEqual([
      "error",
      "cena",
      "taxi",
      "almuerzo",
      "cafe",
    ]);

    expect((await list("from=2026-12-01&to=2026-12-31")).total).toBe(4);
    expect((await list("from=2026-11-01&to=2026-12-31&category=Alimentación")).total).toBe(3);
    expect((await list("from=2026-11-01&to=2026-12-31&method=Zelle")).total).toBe(2);
    expect(
      (await list("from=2026-11-01&to=2026-12-31&status=Pendiente")).expenses[0]?.description,
    ).toBe("cena");
    const range = await list("from=2026-11-01&to=2026-12-31&min=6&max=20");
    expect(range.expenses.map((e) => e.description).sort()).toEqual(["almuerzo", "taxi"]);
    const page2 = await list("from=2026-11-01&to=2026-12-31&page=2&pageSize=2");
    expect(page2).toMatchObject({ page: 2, pageSize: 2, total: 5 });
    expect(page2.expenses).toHaveLength(2);

    const bad = await c.call("/api/web/expenses?min=abc");
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "Monto inválido. Ejemplo: 25,50" });
  });

  it("creates an expense and exports the filtered list as CSV", async () => {
    const { h, tg, c } = await loggedIn();
    await seed(h, tg);
    const created = await c.call("/api/web/expenses", {
      body: {
        amount: "12,50",
        currency: "USD",
        description: "libro",
        category: "c6",
        method: "m3",
        date: "2026-12-10",
      },
    });
    expect(created.status).toBe(201);
    expect(((await created.json()) as { expense: { number: number } }).expense.number).toBe(6);
    // A budget alert comes back with the created expense.
    await h.text(tg, "/presupuesto educacion 20");
    const over = await c.call("/api/web/expenses", {
      body: {
        amount: "8",
        currency: "USD",
        description: "curso",
        category: "c6",
        method: "m3",
        date: "2026-12-11",
      },
    });
    const overBody = (await over.json()) as {
      budgetAlert: string | null;
      budgetAlertInfo: Record<string, unknown> | null;
    };
    expect(overBody.budgetAlert).toBe(
      "🔴 Llegaste al presupuesto de Educación de diciembre: $20.50 de $20.00 (102 %).",
    );
    expect(overBody.budgetAlertInfo).toMatchObject({
      category: "Educación",
      month: "2026-12",
      threshold: 100,
      spentCents: 2_050,
      limitCents: 2_000,
    });

    const csv = await c.call("/api/web/export.csv?from=2026-12-01&to=2026-12-31&method=Zelle");
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toContain(
      'attachment; filename="gastos-2026-12-01_2026-12-31.csv"',
    );
    const text = await csv.text();
    expect(text.trim().split("\r\n")).toHaveLength(3); // header + cena + error
  });

  it("never shows another user's data", async () => {
    const a = await loggedIn();
    await seed(a.h, a.tg);
    const otherTg = nextTgId();
    await registerViaBot(a.h, otherTg);
    const b = client(a.h, "203.0.113.99");
    await b.call("/api/web/login", {
      body: { identifier: `user${String(otherTg)}@example.com`, password: "Gastos2026" },
    });
    const list = (await (
      await b.call("/api/web/expenses?from=2026-11-01&to=2026-12-31")
    ).json()) as {
      total: number;
    };
    expect(list.total).toBe(0);
    const dash = (await (
      await b.call("/api/web/dashboard?from=2026-11-01&to=2026-12-31")
    ).json()) as {
      summary: { count: number };
    };
    expect(dash.summary.count).toBe(0);
    const csv = await (await b.call("/api/web/export.csv?from=2026-11-01&to=2026-12-31")).text();
    expect(csv.trim().split("\r\n")).toHaveLength(1);
  });
});

/** The reset link the bot sent to `tg` (inline URL button), or undefined. */
describe("web budgets", () => {
  it("lists, sets, changes and removes budgets of the user only", async () => {
    const { h, tg, c } = await loggedIn();
    await h.text(tg, "/g 50 usd cena comida pm d=2026-12-03");
    const empty = await c.call("/api/web/budgets?month=2026-12");
    expect(await empty.json()).toEqual({ month: "2026-12", budgets: [] });

    const saved = await c.call("/api/web/budgets", { body: { category: "c3", amount: "200" } });
    expect(await saved.json()).toEqual({ saved: "Alimentación", amountCents: 20_000 });
    await c.call("/api/web/budgets", { body: { category: "c3", amount: "$62,50" } });
    expect(await (await c.call("/api/web/budgets?month=2026-12")).json()).toEqual({
      month: "2026-12",
      budgets: [
        { category: "Alimentación", code: "c3", limitCents: 6_250, spentCents: 5_000, percent: 80 },
      ],
    });
    // Another month: nothing spent. No month = current month.
    const nov = (await (await c.call("/api/web/budgets?month=2026-11")).json()) as {
      budgets: { spentCents: number }[];
    };
    expect(nov.budgets[0]?.spentCents).toBe(0);
    expect((await c.call("/api/web/budgets")).status).toBe(200);

    // Another user sees nothing.
    const other = await loggedIn();
    expect(
      ((await (await other.c.call("/api/web/budgets?month=2026-12")).json()) as { budgets: [] })
        .budgets,
    ).toEqual([]);

    const removed = await c.call("/api/web/budgets", { body: { category: "c3", amount: "0" } });
    expect(await removed.json()).toEqual({ removed: "Alimentación" });
    expect(
      (await c.call("/api/web/budgets", { body: { category: "c3", amount: "0" } })).status,
    ).toBe(404);
  });

  it("removes a budget by name and validates input", async () => {
    const { h, tg, c } = await loggedIn();
    await h.text(tg, "/categorias agregar Mascotas");
    await h.text(tg, "/presupuesto mascotas 40");
    await h.text(tg, "/categorias borrar Mascotas");
    const list = (await (await c.call("/api/web/budgets?month=2026-12")).json()) as {
      budgets: { category: string; code: string | null }[];
    };
    expect(list.budgets).toEqual([expect.objectContaining({ category: "Mascotas", code: null })]);
    const r = await c.call("/api/web/budgets", { body: { name: "Mascotas", amount: "0" } });
    expect(await r.json()).toEqual({ removed: "Mascotas" });

    const bad = async (body: Record<string, unknown>) => {
      const res = await c.call("/api/web/budgets", { body });
      return { status: res.status, error: ((await res.json()) as { error: string }).error };
    };
    expect(await bad({ category: "c3", amount: "300 bs" })).toEqual({
      status: 400,
      error: "Los presupuestos van en dólares.",
    });
    expect((await bad({ category: "c3", amount: "mucho" })).status).toBe(400);
    expect((await bad({ category: "c3", amount: "9999999" })).error).toBe("Monto demasiado alto.");
    expect((await bad({ category: "zz", amount: "10" })).error).toBe("Elige una categoría.");
    expect((await bad({ name: "Algo", amount: "10" })).error).toBe("Elige una categoría.");
    expect((await c.call("/api/web/budgets?month=2026-13")).status).toBe(400);
    const notJson = await c.call("/api/web/budgets", { body: "x" });
    expect(notJson.status).toBe(400);
  });
});

function sentResetLink(h: Harness, tg: number): string | undefined {
  for (const c of [...h.calls].reverse()) {
    if (c.method !== "sendMessage" || c.payload.chat_id !== tg) continue;
    const markup = c.payload.reply_markup as { inline_keyboard?: { url?: string }[][] } | undefined;
    const url = markup?.inline_keyboard?.[0]?.[0]?.url;
    if (url) return url;
  }
  return undefined;
}

describe("web forgot / reset password", () => {
  it("sends a one-time link to the linked Telegram chat and resets the password", async () => {
    const { h, tg, email } = await setup();
    const other = client(h, "203.0.113.50");
    expect(
      (await other.call("/api/web/login", { body: { identifier: email, password: "Gastos2026" } }))
        .status,
    ).toBe(200);

    const c = client(h, "203.0.113.51");
    const forgot = await c.call("/api/web/forgot", { body: { identifier: email } });
    expect(forgot.status).toBe(200);
    const generic = (await forgot.json()) as { message: string };
    expect(generic.message).toContain("Telegram");

    const link = sentResetLink(h, tg);
    expect(link).toMatch(/^https:\/\/bot\.example\.com\/web\/#reset=[A-Za-z0-9_-]{43}$/);
    const token = (link ?? "").split("#reset=")[1] ?? "";

    const weak = await c.call("/api/web/reset", { body: { token, password: "corta" } });
    expect(weak.status).toBe(400);
    expect(((await weak.json()) as { error: string }).error).toContain("8+ caracteres");

    const done = await c.call("/api/web/reset", { body: { token, password: "Nueva2027" } });
    expect(done.status).toBe(200);
    // All sessions closed, the user is told on Telegram, and the link is single use.
    expect((await other.call("/api/web/me")).status).toBe(401);
    expect(h.calls.at(-1)?.payload.text).toContain("Tu clave se cambió desde la web");
    expect(JSON.stringify(h.calls)).not.toContain("Nueva2027");
    const again = await c.call("/api/web/reset", { body: { token, password: "Otra20288" } });
    expect(again.status).toBe(400);
    expect(((await again.json()) as { error: string }).error).toContain("venció");

    const login = await c.call("/api/web/login", {
      body: { identifier: email, password: "Nueva2027" },
    });
    expect(login.status).toBe(200);
  });

  it("answers the same for unknown accounts and sends nothing", async () => {
    const { h } = await setup();
    const before = h.calls.length;
    const c = client(h, "203.0.113.52");
    const r = await c.call("/api/web/forgot", { body: { identifier: "nadie@example.com" } });
    expect(r.status).toBe(200);
    const known = await setup();
    const k = await client(known.h, "203.0.113.53").call("/api/web/forgot", {
      body: { identifier: known.email },
    });
    expect(await r.json()).toEqual(await k.json());
    expect(h.calls.length).toBe(before);
  });

  it("validates input, enforces same-origin JSON and rate-limits", async () => {
    const { h, email } = await setup();
    const c = client(h, "203.0.113.54");
    expect((await c.call("/api/web/forgot", { body: { identifier: "x" } })).status).toBe(400);
    expect(
      (
        await c.call("/api/web/forgot", {
          body: { identifier: email },
          origin: "https://evil.example",
        })
      ).status,
    ).toBe(403);
    for (let i = 0; i < 5; i++) await c.call("/api/web/forgot", { body: { identifier: email } });
    expect((await c.call("/api/web/forgot", { body: { identifier: email } })).status).toBe(429);
    expect(
      (await c.call("/api/web/reset", { body: { token: "bad", password: "Nueva2027" } })).status,
    ).toBe(400);
  });
});

describe("web account", () => {
  it("changes the password keeping this browser signed in and closing the rest", async () => {
    const { h, tg, email, c } = await loggedIn();
    const other = client(h, "203.0.113.60");
    await other.call("/api/web/login", { body: { identifier: email, password: "Gastos2026" } });

    const wrong = await c.call("/api/web/password", {
      body: { current: "Nope12345", password: "Nueva2027" },
    });
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { error: string }).error).toContain("actual");
    const same = await c.call("/api/web/password", {
      body: { current: "Gastos2026", password: "Gastos2026" },
    });
    expect(same.status).toBe(400);

    const before = c.cookie();
    const ok = await c.call("/api/web/password", {
      body: { current: "Gastos2026", password: "Nueva2027" },
    });
    expect(ok.status).toBe(200);
    expect(c.cookie()).not.toBe(before);
    expect((await c.call("/api/web/me")).status).toBe(200);
    expect((await other.call("/api/web/me")).status).toBe(401);
    // The bot session is closed too, and the user is told on Telegram.
    expect((await h.text(tg, "/perfil")).replies[0]).toContain("Inicia sesión");
    expect(
      h.calls.some((x) => String(x.payload.text).includes("Tu clave se cambió desde la web")),
    ).toBe(true);
  });

  it("closes every session (bot and web)", async () => {
    const { h, tg, email, c } = await loggedIn();
    const other = client(h, "203.0.113.61");
    await other.call("/api/web/login", { body: { identifier: email, password: "Gastos2026" } });
    const r = await c.call("/api/web/logout-all", { body: {} });
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await c.call("/api/web/me")).status).toBe(401);
    expect((await other.call("/api/web/me")).status).toBe(401);
    expect((await h.text(tg, "/perfil")).replies[0]).toContain("Inicia sesión");
  });
});

describe("web profile (full name)", () => {
  it("/me returns the name, POST /api/web/profile sets, validates and removes it", async () => {
    const { c } = await loggedIn();
    const me = async () =>
      ((await (await c.call("/api/web/me")).json()) as { user: { fullName: string | null } }).user;
    expect((await me()).fullName).toBeNull();

    const ok = await c.call("/api/web/profile", { body: { fullName: " José  Gómez " } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ fullName: "José Gómez" });
    expect((await me()).fullName).toBe("José Gómez");

    const bad = await c.call("/api/web/profile", { body: { fullName: "<script>" } });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toContain("Usa solo letras");
    expect((await c.call("/api/web/profile", { body: { fullName: "J".repeat(61) } })).status).toBe(
      400,
    );
    expect((await c.call("/api/web/profile", { body: { fullName: 42 } })).status).toBe(400);
    expect((await me()).fullName).toBe("José Gómez");

    expect(await (await c.call("/api/web/profile", { body: { fullName: "" } })).json()).toEqual({
      fullName: null,
    });
    expect((await me()).fullName).toBeNull();
  });

  it("needs a session and only changes the caller's own account", async () => {
    const a = await loggedIn();
    const b = await loggedIn();
    expect(
      (await client(a.h).call("/api/web/profile", { body: { fullName: "Intruso" } })).status,
    ).toBe(401);
    await a.c.call("/api/web/profile", { body: { fullName: "Ana" } });
    const bMe = (await (await b.c.call("/api/web/me")).json()) as {
      user: { fullName: string | null };
    };
    expect(bMe.user.fullName).toBeNull();
  });
});

/** The URL of the "🖥 Abrir el dashboard" button in the bot's last reply. */
function dashboardUrl(calls: ApiCall[]): string {
  const markup = calls.filter((c) => c.method === "sendMessage").at(-1)?.payload.reply_markup as
    { inline_keyboard?: { text: string; url?: string }[][] } | undefined;
  const button = markup?.inline_keyboard?.flat().find((b) => b.text === msgWebLink.button);
  return button?.url ?? "";
}

describe("dashboard link from the bot (/web)", () => {
  it("opens a web session without the password, once; the token rides in the # fragment", async () => {
    const { h, tg } = await setup();
    const sent = await h.text(tg, "/web");
    expect(sent.replies[0]).toBe(msgWebLink.ready);
    const url = new URL(dashboardUrl(sent.calls));
    expect(`${url.origin}${url.pathname}`).toBe(`${ORIGIN}/web/`);
    expect(url.search).toBe("");
    const token = /^#login=([A-Za-z0-9_-]{43})$/.exec(url.hash)?.[1] ?? "";
    expect(token).not.toBe("");

    // A browser that was signed in to another account: that session is replaced and revoked.
    const other = await loggedIn();
    const c = client(h);
    c.setCookie(other.c.cookie());
    const oldCookie = c.cookie();
    const r = await c.call("/api/web/link-login", { body: { token } });
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toContain("HttpOnly");
    expect(c.cookie()).not.toBe(oldCookie);
    const me = (await (await c.call("/api/web/me")).json()) as { user: { identifier: string } };
    expect(me.user.identifier).toBe("u***@example.com");
    const stale = client(h);
    stale.setCookie(oldCookie);
    expect((await stale.call("/api/web/me")).status).toBe(401);

    // Single use.
    const again = await client(h).call("/api/web/link-login", { body: { token } });
    expect(again.status).toBe(401);
    expect(((await again.json()) as { error: string }).error).toContain("El enlace venció");
  });

  it("is offered from ⚙️ Más and from the summary, and needs a session", async () => {
    const { h, tg } = await setup();
    const fromMenu = await h.callback(tg, MN.web);
    expect(dashboardUrl(fromMenu.calls)).toContain("/web/#login=");
    const summary = await h.text(tg, "/resumen");
    const markup = summary.calls.filter((c) => c.method === "sendMessage").at(-1)?.payload
      .reply_markup as { inline_keyboard: { callback_data?: string }[][] };
    expect(markup.inline_keyboard.flat().map((b) => b.callback_data)).toContain(MN.web);

    expect((await h.text(nextTgId(), "/web")).replies[0]).toContain("Inicia sesión");
  });

  it("rejects bad tokens and requires same-origin JSON", async () => {
    const { h } = await setup();
    const c = client(h, "192.0.2.55");
    expect((await c.call("/api/web/link-login", { body: { token: "x" } })).status).toBe(401);
    expect(
      (await c.call("/api/web/link-login", { body: { token: "A".repeat(43) }, origin: null }))
        .status,
    ).toBe(403);
  });
});

describe("web login notice (PLAN 8.8.1)", () => {
  const noticesTo = (calls: ApiCall[], tg: number) =>
    calls.filter(
      (c) =>
        c.method === "sendMessage" &&
        c.payload.chat_id === tg &&
        String(c.payload.text).startsWith("🖥 Nuevo inicio de sesión en la web"),
    );

  it("tells the owner on Telegram, with the time and the browser", async () => {
    const { h, tg, email } = await setup();
    const start = h.calls.length;
    const res = await h.worker.fetch(
      new Request(`${ORIGIN}/api/web/login`, {
        method: "POST",
        headers: {
          origin: ORIGIN,
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.70",
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
        },
        body: JSON.stringify({ identifier: email, password: "Gastos2026" }),
      }),
      env,
    );
    expect(res.status).toBe(200);
    const [notice] = noticesTo(h.calls.slice(start), tg);
    expect(notice?.payload.text).toBe(
      "🖥 Nuevo inicio de sesión en la web (15/12 11:00, Chrome en Windows).\nSi no fuiste tú, toca el botón.",
    );
    const kb = notice?.payload.reply_markup as { inline_keyboard: { callback_data?: string }[][] };
    expect(kb.inline_keyboard.flat().map((b) => b.callback_data)).toEqual([WEB_LOGIN_NOT_ME]);
  });

  it("failed logins send nothing; the bot link login also notifies", async () => {
    const { h, tg, email } = await setup();
    const start = h.calls.length;
    await client(h, "203.0.113.71").call("/api/web/login", {
      body: { identifier: email, password: "Wrong12345" },
    });
    expect(noticesTo(h.calls.slice(start), tg)).toHaveLength(0);

    const token = /#login=(.+)$/.exec(dashboardUrl((await h.text(tg, "/web")).calls))?.[1] ?? "";
    const mid = h.calls.length;
    expect((await client(h).call("/api/web/link-login", { body: { token } })).status).toBe(200);
    expect(noticesTo(h.calls.slice(mid), tg)).toHaveLength(1);
  });

  it("“No fui yo” closes every web session, keeps the bot session and works when logged out", async () => {
    const { h, tg, c } = await loggedIn();
    const second = client(h, "203.0.113.72");
    await second.call("/api/web/login", {
      body: { identifier: `user${String(tg)}@example.com`, password: "Gastos2026" },
    });
    const r = await h.callback(tg, WEB_LOGIN_NOT_ME);
    expect(r.replies[0]).toBe(msgWebLogin.notMe);
    expect((await c.call("/api/web/me")).status).toBe(401);
    expect((await second.call("/api/web/me")).status).toBe(401);
    expect((await h.text(tg, "/tasa")).replies[0]).not.toContain("Inicia sesión");

    // Logged out of the bot: the button still works.
    const again = await loggedIn();
    await again.h.text(again.tg, "/logout");
    const r2 = await again.h.callback(again.tg, WEB_LOGIN_NOT_ME);
    expect(r2.replies[0]).toBe(msgWebLogin.notMe);
    expect((await again.c.call("/api/web/me")).status).toBe(401);

    // A Telegram user without an account.
    expect((await h.callback(nextTgId(), WEB_LOGIN_NOT_ME)).replies[0]).toBe(msgWebLogin.noAccount);
  });
});
