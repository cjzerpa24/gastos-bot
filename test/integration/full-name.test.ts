import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { setFullName } from "../../src/app/auth/profile";
import { msgFullName } from "../../src/bot/commands/full-name";
import { msg } from "../../src/bot/format";
import { D1UsersRepo } from "../../src/infra/d1/users-repo";
import { makeHarness, registerViaBot } from "../bot-harness";
import { insertUser, nextTgId } from "../helpers";

const users = new D1UsersRepo(env.DB);
const deps = { users };

describe("setFullName (use case)", () => {
  it("stores the normalized name, removes it with null, and only touches that user", async () => {
    const a = await insertUser();
    const b = await insertUser();
    expect(a.fullName).toBeNull();

    expect(await setFullName(deps, a.id, "  maría   Pérez ")).toEqual({
      ok: true,
      value: "maría Pérez",
    });
    expect((await users.findById(a.id))?.fullName).toBe("maría Pérez");
    expect((await users.findById(b.id))?.fullName).toBeNull();

    expect(await setFullName(deps, a.id, "M4ría")).toEqual({ ok: false, error: "charset" });
    expect((await users.findById(a.id))?.fullName).toBe("maría Pérez");

    expect(await setFullName(deps, a.id, null)).toEqual({ ok: true, value: null });
    expect((await users.findById(a.id))?.fullName).toBeNull();
    expect(await setFullName(deps, 987_654_321, "Ana")).toEqual({
      ok: false,
      error: "not_found",
    });
  });
});

describe("/nombre in the bot", () => {
  it("asks for the name, keeps asking on invalid input, and shows it in /perfil and on login", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    expect((await h.text(tg, "/perfil")).replies[0]).toContain("• Nombre: — (ponlo con /nombre)");

    expect((await h.text(tg, "/nombre")).replies[0]).toBe(msgFullName.ask(null));
    expect((await h.text(tg, "x")).replies[0]).toBe(msgFullName.error("length"));
    expect((await h.text(tg, "R2D2")).replies[0]).toBe(msgFullName.error("charset"));
    expect((await h.text(tg, "María  Pérez")).replies[0]).toBe(msgFullName.saved("María Pérez"));
    // The flow ended: plain text is not taken as a name any more.
    expect((await h.text(tg, "Otro Nombre")).replies[0]).not.toContain("te llamaré");
    expect((await h.text(tg, "/perfil")).replies[0]).toContain("• Nombre: María Pérez");

    await h.text(tg, "/logout");
    await h.text(tg, "/login");
    await h.text(tg, `user${String(tg)}@example.com`);
    expect((await h.text(tg, "Gastos2026")).replies[0]).toBe(msg.loggedInAs("María Pérez"));
  });

  it("takes the name as an argument and removes it with «borrar»", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    expect((await h.text(tg, "/nombre Ana Lucía Ríos")).replies[0]).toBe(
      msgFullName.saved("Ana Lucía Ríos"),
    );
    expect((await h.text(tg, "/nombre")).replies[0]).toBe(msgFullName.ask("Ana Lucía Ríos"));
    expect((await h.text(tg, "borrar")).replies[0]).toBe(msgFullName.removed);
    expect((await h.text(tg, "/perfil")).replies[0]).toContain("• Nombre: —");
    expect((await h.text(tg, "/nombre 123")).replies[0]).toBe(msgFullName.error("charset"));
  });

  it("needs a session", async () => {
    const h = makeHarness();
    expect((await h.text(nextTgId(), "/nombre Ana")).replies[0]).toContain("Inicia sesión");
  });
});
