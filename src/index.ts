import { createBot } from "./bot/bot";
import type { Env } from "./env";
import { buildDeps } from "./infra/d1/deps";
import { createWorker } from "./worker";

const worker = createWorker((env: Env) =>
  createBot({ token: env.BOT_TOKEN, makeDeps: () => buildDeps(env) }),
);

export default {
  fetch: (request, env) => worker.fetch(request, env),
} satisfies ExportedHandler<Env>;
