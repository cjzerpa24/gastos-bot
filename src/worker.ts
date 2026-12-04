import { webhookCallback, type Bot } from "grammy";
import type { AppDeps } from "./app/deps";
import type { MarketRateSource } from "./app/rates/market-rates";
import type { BotContext } from "./bot/context";
import { readConfig, type Env } from "./env";
import { marketSourceFromEnv } from "./infra/montosve";
import { log } from "./log";
import { handleApi } from "./miniapp/api";
import { countQueries } from "./infra/d1/query-counter";
import { runScheduled } from "./scheduled";
import { handleWebApi } from "./web/api";

/** Public: the bot's @username, for the web's "create account" deep link. */
async function botInfoResponse(bot: Bot<BotContext>): Promise<Response> {
  try {
    await bot.init(); // once per isolate (getMe), cached by grammY
    return new Response(JSON.stringify({ username: bot.botInfo.username }), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "public, max-age=3600",
      },
    });
  } catch (e) {
    log.error("bot_info_error", { error: e instanceof Error ? e.message : "unknown" });
    return new Response(JSON.stringify({ error: "No disponible." }), { status: 503 });
  }
}

/** `publicUrl` returns the Worker's https origin, learned from the webhook request. */
export type BotFactory = (
  env: Env,
  publicUrl: () => string | undefined,
  background: (updateId: number) => ((task: Promise<unknown>) => void) | undefined,
) => Bot<BotContext>;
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
  /** `waitUntil` of in-flight webhook requests, by update_id (unique per bot). */
  const inFlight = new Map<number, (task: Promise<unknown>) => void>();

  function getBot(env: Env): Bot<BotContext> {
    bot ??= makeBot(
      env,
      () => origin,
      (id) => inFlight.get(id),
    );
    return bot;
  }

  function getWebhook(env: Env): Handler {
    webhook ??= webhookCallback(getBot(env), "cloudflare-mod", {
      secretToken: env.WEBHOOK_SECRET,
    });
    return webhook;
  }

  return {
    async fetch(
      request: Request,
      env: Env,
      ctx?: { waitUntil(task: Promise<unknown>): void },
    ): Promise<Response> {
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
        let updateId: number | undefined;
        if (ctx) {
          const raw: unknown = await request
            .clone()
            .json()
            .catch(() => null);
          const id = (raw as { update_id?: unknown } | null)?.update_id;
          if (typeof id === "number") {
            updateId = id;
            inFlight.set(id, (task) => {
              ctx.waitUntil(task);
            });
          }
        }
        try {
          return await getWebhook(env)(request);
        } catch (e) {
          log.error("webhook_error", { error: e });
          // 200 so Telegram does not retry an update that crashes deterministically.
          return new Response("error", { status: 200 });
        } finally {
          if (updateId !== undefined) inFlight.delete(updateId);
        }
      }
      if (url.pathname === "/api/web/bot" && request.method === "GET") {
        return botInfoResponse(getBot(env));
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
      const config = readConfig(env);
      const counted = countQueries(env.DB);
      await runScheduled(controller.cron, makeDeps({ ...env, DB: counted.db }), getBot(env).api, {
        queriesUsed: counted.count,
        market: makeMarketSource(env),
        adminTelegramId: config.adminTelegramId,
        rateSuspiciousPct: config.rateSuspiciousPct,
      });
    },
  };
}
