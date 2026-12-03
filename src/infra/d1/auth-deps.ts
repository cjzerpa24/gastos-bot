import type { AuthDeps } from "../../app/auth/deps";
import { readConfig, type Env } from "../../env";
import { hashPassword, verifyPassword } from "../crypto/password";
import { D1AuthAttemptsRepo } from "./auth-attempts-repo";
import { D1OneTimeTokensRepo, D1PasswordResetsRepo } from "./password-resets-repo";
import { D1SessionsRepo } from "./sessions-repo";
import { D1UsersRepo } from "./users-repo";
import { D1WebSessionsRepo } from "./web-sessions-repo";

export const webCryptoHasher = { hash: hashPassword, verify: verifyPassword };

export function buildAuthDeps(env: Env, now: () => Date = () => new Date()): AuthDeps {
  return {
    users: new D1UsersRepo(env.DB),
    sessions: new D1SessionsRepo(env.DB),
    webSessions: new D1WebSessionsRepo(env.DB),
    passwordResets: new D1PasswordResetsRepo(env.DB),
    webLoginLinks: new D1OneTimeTokensRepo(env.DB, "web_login_links"),
    attempts: new D1AuthAttemptsRepo(env.DB),
    hasher: webCryptoHasher,
    config: readConfig(env),
    now,
  };
}
