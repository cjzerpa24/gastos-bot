import type { AppDeps } from "../../app/deps";
import type { Env } from "../../env";
import { buildAuthDeps } from "./auth-deps";
import { D1ConversationsRepo } from "./conversations-repo";

export function buildDeps(env: Env, now: () => Date = () => new Date()): AppDeps {
  return {
    ...buildAuthDeps(env, now),
    conversations: new D1ConversationsRepo(env.DB),
  };
}
