import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { msg } from "../../src/bot/format";
import { makeHarness, registerViaBot } from "../bot-harness";
import { nextTgId } from "../helpers";

describe("create an account from the web", () => {
  it("GET /api/web/bot returns the bot username without a session (cacheable)", async () => {
    const h = makeHarness();
    const res = await h.worker.fetch(new Request("https://bot.example.com/api/web/bot"), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ username: "gastos_test_bot" });
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
    const post = await h.worker.fetch(
      new Request("https://bot.example.com/api/web/bot", {
        method: "POST",
        headers: { origin: "https://bot.example.com", "content-type": "application/json" },
        body: "{}",
      }),
      env,
    );
    expect(post.status).toBe(401); // only GET is public
  });

  it("the deep link /start registro starts the registration; with a session it just welcomes", async () => {
    const h = makeHarness();
    const tg = nextTgId();
    const r = await h.text(tg, "/start registro");
    expect(r.replies).toEqual([msg.askInviteCode]);
    expect((await h.text(tg, "/start otra-cosa")).replies[0]).toBe(msg.welcomeAnon);

    const tg2 = await registerViaBot(h, nextTgId());
    expect((await h.text(tg2, "/start registro")).replies[0]).toBe(msg.welcomeUser);
  });
});
