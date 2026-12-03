import { webhookCallback, type Bot } from "grammy";
import type { AppDeps } from "./app/deps";
import type { MarketRateSource } from "./app/rates/market-rates";
import type { BotContext } from "./bot/context";
import type { Env } from "./env";
import { marketSourceFromEnv } from "./infra/montosve";
import { log } from "./log";
import { handleApi } from "./miniapp/api";
import { runScheduled } from "./scheduled";
import { handleWebApi } from "./web/api";

/** `publicUrl` returns the Worker's https origin, learned from the webhook request. */
export type BotFactory = (env: Env, publicUrl: () => string | undefined) => Bot<BotContext>;
type Handler = (request: Request) => Promise<Response>;

/** Builds the Worker handlers. The bot and its webhook handler are cached per isolate. */
export function createWorker(
  makeBot: BotFactory,
  makeDeps: (env: Env) => AppDeps,
  makeMarketSource: (env: Env) => MarketRateSource | null = marketSourceFromEnv,
) {
  let bot: Bot<BotContext> | undefined;
  let webhook: Handler | undefined;
  let origin: string | undefined;

  function getBot(env: Env): Bot<BotContext> {
    bot ??= makeBot(env, () => origin);
    return bot;
  }

  function getWebhook(env: Env): Handler {
    webhook ??= webhookCallback(getBot(env), "cloudflare-mod", {
      secretToken: env.WEBHOOK_SECRET,
    });
    return webhook;
  }

  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname === "/health" && request.method === "GET") {
        return new Response("ok", { status: 200 });
      }
      if (url.pathname === "/webhook") {
        if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
        // Reject before parsing anything if the secret header is wrong (grammY checks again).
        if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
          return new Response("Unauthorized", { status: 401 });
        }
        if (url.protocol === "https:") origin = url.origin;
        try {
          return await getWebhook(env)(request);
        } catch (e) {
          log.error("webhook_error", { error: e });
          // 200 so Telegram does not retry an update that crashes deterministically.
          return new Response("error", { status: 200 });
        }
      }
      if (url.pathname.startsWith("/api/web/")) {
        return handleWebApi(request, makeDeps(env), getBot(env).api);
      }
      if (url.pathname.startsWith("/api/")) {
        return handleApi(request, env.BOT_TOKEN, makeDeps(env));
      }
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response("Not found", { status: 404 });
    },

    async scheduled(controller: { cron: string }, env: Env): Promise<void> {
      await runScheduled(controller.cron, makeDeps(env), getBot(env).api, makeMarketSource(env));
    },
  };
}
