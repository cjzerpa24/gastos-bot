import { createBot } from "./bot/bot";
import type { Env } from "./env";
import { buildDeps } from "./infra/d1/deps";
import { createWorker } from "./worker";

const worker = createWorker(
  (env: Env, publicUrl) =>
    createBot({ token: env.BOT_TOKEN, makeDeps: () => buildDeps(env), publicUrl }),
  (env: Env) => buildDeps(env),
);

export default {
  fetch: (request, env) => worker.fetch(request, env),
  scheduled: (controller, env, ctx) => {
    ctx.waitUntil(worker.scheduled(controller, env));
  },
} satisfies ExportedHandler<Env>;
