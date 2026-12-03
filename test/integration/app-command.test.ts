import { describe, expect, it } from "vitest";
import { makeHarness, registerViaBot } from "../bot-harness";
import { nextTgId } from "../helpers";

describe("/app", () => {
  it("replies with a web_app button pointing at this Worker", async () => {
    const h = makeHarness();
    const tg = await registerViaBot(h, nextTgId());
    const r = await h.text(tg, "/app");
    const markup = r.calls[0]?.payload.reply_markup as {
      inline_keyboard: { text: string; web_app?: { url: string } }[][];
    };
    expect(markup.inline_keyboard[0]?.[0]?.web_app?.url).toBe("https://bot.example.com/miniapp/");
  });

  it("requires a session", async () => {
    const h = makeHarness();
    expect((await h.text(nextTgId(), "/app")).replies[0]).toContain("Inicia sesión");
  });
});
