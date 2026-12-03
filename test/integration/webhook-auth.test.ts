import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { makeHarness, registerViaBot } from "../bot-harness";
import { nextTgId } from "../helpers";

const deleted = (
  calls: { method: string; payload: Record<string, unknown> }[],
  messageId: number,
) => calls.some((c) => c.method === "deleteMessage" && c.payload.message_id === messageId);

describe("webhook security", () => {
  it("returns 401 without or with a wrong secret and processes nothing", async () => {
    const h = makeHarness();
    const update = h.message(nextTgId(), { text: "/start" });
    expect((await h.post(update, null)).status).toBe(401);
    expect((await h.post(update, "wrong")).status).toBe(401);
    expect(h.calls).toHaveLength(0);
  });

  it("rejects GET on /webhook", async () => {
    const h = makeHarness();
    const { exports } = await import("cloudflare:workers");
    const res = await exports.default.fetch("https://x/webhook");
    expect(res.status).toBe(405);
    expect(h.calls).toHaveLength(0);
  });

  it("ignores group chats", async () => {
    const h = makeHarness();
    const tg = nextTgId();
    const u = h.message(tg, { text: "/start", chat: { id: -100, type: "group", title: "g" } });
    await h.post(u);
    expect(h.calls.map((c) => c.payload.text)).toEqual([
      "🔒 Por seguridad solo funciono en chats privados.",
    ]);
  });
});

describe("require-session", () => {
  it("lets public commands through without a session", async () => {
    const h = makeHarness();
    const tg = nextTgId();
    expect((await h.text(tg, "/start")).replies[0]).toContain("/registro");
    expect((await h.text(tg, "/ayuda")).replies[0]).toContain("/login");
    expect((await h.text(tg, "/cancelar")).replies[0]).toBe("No hay ningún proceso en curso.");
  });

  it.each(["/logout", "/perfil", "/clave", "/g 25 usd almuerzo #comida @cash", "/resumen", "hola"])(
    "blocks %s without a session",
    async (text) => {
      const h = makeHarness();
      const r = await h.text(nextTgId(), text);
      expect(r.res.status).toBe(200);
      expect(r.replies).toEqual(["🔒 Inicia sesión con /login (o crea tu cuenta con /registro)."]);
    },
  );

  it("blocks callback queries without a session", async () => {
    const h = makeHarness();
    const r = await h.callback(nextTgId(), "x:1");
    expect(r.calls[0]?.method).toBe("answerCallbackQuery");
    expect(r.calls[0]?.payload.show_alert).toBe(true);
  });
});

describe("registration flow", () => {
  it("registers end to end and deletes password messages", async () => {
    const h = makeHarness();
    const tg = nextTgId();
    expect((await h.text(tg, "/registro")).replies).toEqual([
      "🔑 Escribe el código de invitación.",
    ]);
    const code = await h.text(tg, "INVITE123");
    expect(deleted(code.calls, code.update.message.message_id)).toBe(true);
    expect(code.replies[0]).toContain("email o teléfono");

    expect((await h.text(tg, "no-es-email@")).replies[0]).toContain("email no es válido");
    const askName = await h.text(tg, `user${tg}@example.com`);
    expect(askName.replies[0]).toContain("¿Cómo te llamas?");
    expect((await h.text(tg, "R2D2")).replies[0]).toContain("Usa solo letras");
    expect((await h.text(tg, "  Carlos   Zerpa ")).replies[0]).toContain("Elige una clave");

    const weak = await h.text(tg, "corta");
    expect(deleted(weak.calls, weak.update.message.message_id)).toBe(true);
    expect(weak.replies[0]).toContain("8+ caracteres");

    const pw = await h.text(tg, "Gastos2026");
    expect(deleted(pw.calls, pw.update.message.message_id)).toBe(true);
    expect(pw.replies).toEqual(["🔁 Repite la clave."]);

    const mismatch = await h.text(tg, "Gastos2027");
    expect(mismatch.replies[0]).toContain("no coinciden");
    await h.text(tg, "Gastos2026");
    const ok = await h.text(tg, "Gastos2026");
    expect(deleted(ok.calls, ok.update.message.message_id)).toBe(true);
    expect(ok.replies[0]).toMatch(/^✅ Cuenta creada\. ¡Bienvenido\/a, Carlos Zerpa!/);
    // The name survived the password mismatch and was saved with the account.
    const named = await env.DB.prepare("SELECT full_name FROM users WHERE telegram_user_id = ?1")
      .bind(tg)
      .first<{ full_name: string | null }>();
    expect(named?.full_name).toBe("Carlos Zerpa");

    // No reply ever echoes the password.
    expect(h.calls.some((c) => JSON.stringify(c.payload).includes("Gastos2026"))).toBe(false);
    // The password is never stored in conversations.
    const rows = await env.DB.prepare("SELECT data FROM conversations").all<{ data: string }>();
    expect(rows.results.some((r) => r.data.includes("Gastos2026"))).toBe(false);

    expect((await h.text(tg, "/start")).replies[0]).toContain("sesión activa");
    expect((await h.text(tg, "/registro")).replies).toEqual(["Ya tienes cuenta, usa /login."]);
  });

  it("rejects a wrong invite code", async () => {
    const h = makeHarness();
    const tg = nextTgId();
    await h.text(tg, "/registro");
    expect((await h.text(tg, "WRONG")).replies[0]).toContain("Código de invitación inválido");
  });

  it("accepts the shared contact only if it is the sender's", async () => {
    const h = makeHarness();
    const tg = nextTgId();
    await h.text(tg, "/registro");
    await h.text(tg, "INVITE123");
    expect((await h.contact(tg, "584121112233", tg + 1)).replies[0]).toContain("no es tuyo");
    const phone = `58412${String(tg).slice(-7)}`;
    expect((await h.contact(tg, phone)).replies[0]).toContain("¿Cómo te llamas?");
    // The name is optional.
    expect((await h.text(tg, "⏭ Omitir")).replies[0]).toContain("Elige una clave");
    await h.text(tg, "Gastos2026");
    expect((await h.text(tg, "Gastos2026")).replies[0]).toMatch(/^✅/);
    const row = await env.DB.prepare(
      "SELECT phone, phone_verified FROM users WHERE telegram_user_id = ?1",
    )
      .bind(tg)
      .first<{ phone: string; phone_verified: number }>();
    expect(row).toEqual({ phone: `+${phone}`, phone_verified: 1 });
  });

  it("refuses an identifier that is already registered", async () => {
    const h = makeHarness();
    const a = await registerViaBot(h, nextTgId());
    const b = nextTgId();
    await h.text(b, "/registro");
    await h.text(b, "INVITE123");
    expect((await h.text(b, `user${a}@example.com`)).replies[0]).toContain("ya está registrado");
  });

  it("/cancelar aborts the flow", async () => {
    const h = makeHarness();
    const tg = nextTgId();
    await h.text(tg, "/registro");
    expect((await h.text(tg, "/cancelar")).replies).toEqual(["❌ Proceso cancelado."]);
    expect((await h.text(tg, "INVITE123")).replies[0]).toContain("Inicia sesión");
  });

  it("expires after 10 minutes and deletes a late password", async () => {
    let now = new Date();
    const h = makeHarness({ now: () => now });
    const tg = nextTgId();
    await h.text(tg, "/registro");
    await h.text(tg, "INVITE123");
    await h.text(tg, `user${tg}@example.com`);
    await h.text(tg, "omitir");
    now = new Date(now.getTime() + 11 * 60_000);
    const late = await h.text(tg, "Gastos2026");
    expect(late.replies[0]).toContain("venció");
    expect(deleted(late.calls, late.update.message.message_id)).toBe(true);
  });
});

describe("login / logout / password / profile", () => {
  it("logs in, rejects a wrong password generically, and logs out", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    expect((await h.text(tg, "/logout")).replies).toEqual(["👋 Sesión cerrada."]);
    expect((await h.text(tg, "/perfil")).replies[0]).toContain("Inicia sesión");

    await h.text(tg, "/login");
    await h.text(tg, `user${tg}@example.com`);
    const bad = await h.text(tg, "Wrong1234");
    expect(deleted(bad.calls, bad.update.message.message_id)).toBe(true);
    expect(bad.replies).toEqual([
      "❌ Credenciales inválidas. Intenta de nuevo con /login. ¿Olvidaste tu clave? /recuperar",
    ]);

    await h.text(tg, "/login");
    await h.text(tg, `nobody${tg}@example.com`);
    expect((await h.text(tg, "Gastos2026")).replies[0]).toContain("Credenciales inválidas");

    await h.text(tg, "/login");
    await h.text(tg, `user${tg}@example.com`);
    const ok = await h.text(tg, "Gastos2026");
    expect(deleted(ok.calls, ok.update.message.message_id)).toBe(true);
    expect(ok.replies[0]).toMatch(/^✅ Sesión iniciada/);
    expect((await h.text(tg, "/login")).replies[0]).toContain("Ya tienes una sesión activa");
  });

  it("another Telegram account cannot log into someone else's account", async () => {
    const h = makeHarness();
    const owner = await registerViaBot(h, nextTgId());
    const intruder = nextTgId();
    await h.text(intruder, "/login");
    await h.text(intruder, `user${owner}@example.com`);
    expect((await h.text(intruder, "Gastos2026")).replies[0]).toContain("Credenciales inválidas");
    expect((await h.text(intruder, "/perfil")).replies[0]).toContain("Inicia sesión");
  });

  it("locks login after 5 failures", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    await h.text(tg, "/logout");
    let last: string[] = [];
    for (let i = 0; i < 5; i++) {
      await h.text(tg, "/login");
      await h.text(tg, `user${tg}@example.com`);
      last = (await h.text(tg, "Wrong1234")).replies;
    }
    expect(last).toEqual(["⛔ Demasiados intentos, espera 15 minutos."]);
    expect((await h.text(tg, "/login")).replies).toEqual([
      "⛔ Demasiados intentos, espera 15 minutos.",
    ]);
  });

  it("changes the password deleting all three messages", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    await h.text(tg, "/clave");
    const wrong = await h.text(tg, "Nope12345");
    expect(wrong.replies[0]).toContain("Clave incorrecta");
    const cur = await h.text(tg, "Gastos2026");
    expect(deleted(cur.calls, cur.update.message.message_id)).toBe(true);
    expect((await h.text(tg, "Gastos2026")).replies[0]).toContain("distinta");
    const nw = await h.text(tg, "Nueva2027");
    expect(deleted(nw.calls, nw.update.message.message_id)).toBe(true);
    const conf = await h.text(tg, "Nueva2027");
    expect(deleted(conf.calls, conf.update.message.message_id)).toBe(true);
    expect(conf.replies).toEqual(["✅ Clave cambiada. Cerré tus otras sesiones."]);

    await h.text(tg, "/logout");
    await h.text(tg, "/login");
    await h.text(tg, `user${tg}@example.com`);
    expect((await h.text(tg, "Nueva2027")).replies[0]).toMatch(/^✅ Sesión iniciada/);
  });

  it("/recuperar resets a forgotten password without a session, even when locked", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    await h.text(tg, "/logout");
    for (let i = 0; i < 5; i++) {
      await h.text(tg, "/login");
      await h.text(tg, `user${tg}@example.com`);
      await h.text(tg, "Wrong1234");
    }
    expect((await h.text(tg, "/login")).replies[0]).toContain("Demasiados intentos");

    const start = await h.text(tg, "/recuperar");
    expect(start.replies[0]).toContain("u***@example.com");
    const weak = await h.text(tg, "corta");
    expect(deleted(weak.calls, weak.update.message.message_id)).toBe(true);
    expect(weak.replies[0]).toContain("8+ caracteres");
    const nw = await h.text(tg, "Nueva2027");
    expect(deleted(nw.calls, nw.update.message.message_id)).toBe(true);
    expect(nw.replies).toEqual(["🔁 Repite la clave."]);
    const mismatch = await h.text(tg, "Otra20288");
    expect(mismatch.replies[0]).toContain("no coinciden");
    await h.text(tg, "Nueva2027");
    const conf = await h.text(tg, "Nueva2027");
    expect(deleted(conf.calls, conf.update.message.message_id)).toBe(true);
    expect(conf.replies[0]).toMatch(/^✅ Clave nueva guardada/);
    expect(JSON.stringify(conf.calls)).not.toContain("Nueva2027");
    // Logged in right away, and the lockout is gone.
    expect((await h.text(tg, "/perfil")).replies[0]).toContain("Tu perfil");
    await h.text(tg, "/logout");
    await h.text(tg, "/login");
    await h.text(tg, `user${tg}@example.com`);
    expect((await h.text(tg, "Nueva2027")).replies[0]).toMatch(/^✅ Sesión iniciada/);
  });

  it("/recuperar without an account points to /registro", async () => {
    const h = makeHarness();
    const r = await h.text(nextTgId(), "/recuperar");
    expect(r.replies).toEqual([
      "No hay una cuenta vinculada a este Telegram. Créala con /registro.",
    ]);
  });

  it("shows a masked profile and adds a phone", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    const p = await h.text(tg, "/perfil");
    expect(p.replies[0]).toContain(`u***@example.com`);
    expect(p.replies[0]).toContain("agregar tu teléfono");
    expect((await h.text(tg, "04121234567x")).replies[0]).toContain("teléfono no es válido");
    const phone = `0412${String(tg).slice(-7)}`;
    expect((await h.text(tg, phone)).replies).toEqual(["✅ Listo, lo agregué a tu perfil."]);
    expect((await h.text(tg, "/perfil")).replies[0]).toMatch(/\+58412\*\*\*\d{4}/);
  });

  it("answers unknown text with a hint when logged in", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    expect((await h.text(tg, "/ayuda")).replies[0]).toContain("/resumen");
    expect((await h.text(tg, "/start")).replies[0]).toContain("sesión activa");
  });
});
