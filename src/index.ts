import { createBot } from "./bot/bot";
import type { Env } from "./env";
import { buildDeps } from "./infra/d1/deps";
import { ocrFromEnv } from "./infra/workers-ai-ocr";
import { createWorker } from "./worker";

const worker = createWorker(
  (env: Env, publicUrl, background) =>
    createBot({
      token: env.BOT_TOKEN,
      makeDeps: () => buildDeps(env),
      publicUrl,
      ocr: ocrFromEnv(env),
      background,
    }),
  (env: Env) => buildDeps(env),
);

export default {
  fetch: (request, env, ctx) => worker.fetch(request, env, ctx),
  scheduled: (controller, env, ctx) => {
    ctx.waitUntil(worker.scheduled(controller, env));
  },
} satisfies ExportedHandler<Env>;
