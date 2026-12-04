import type { Config } from "../../env";
import type { PasswordHash } from "../../infra/crypto/password";
import type {
  AuthAttemptsRepo,
  OneTimeTokensRepo,
  PasswordResetsRepo,
  SessionsRepo,
  UsersRepo,
  WebSessionsRepo,
} from "../ports";

export interface PasswordHasher {
  hash(password: string, iterations: number): Promise<PasswordHash>;
  verify(password: string, stored: PasswordHash): Promise<boolean>;
}

export interface AuthDeps {
  users: UsersRepo;
  sessions: SessionsRepo;
  webSessions: WebSessionsRepo;
  passwordResets: PasswordResetsRepo;
  /** One-time links from the bot to the web dashboard. */
  webLoginLinks: OneTimeTokensRepo;
  attempts: AuthAttemptsRepo;
  hasher: PasswordHasher;
  config: Pick<
    Config,
    | "pbkdf2Iterations"
    | "sessionTtlDays"
    | "registrationMode"
    | "registrationCode"
    | "adminTelegramId"
    | "ocrDailyLimitPerUser"
  >;
  now: () => Date;
}
