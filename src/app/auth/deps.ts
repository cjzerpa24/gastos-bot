import type { Config } from "../../env";
import type { PasswordHash } from "../../infra/crypto/password";
import type {
  AuthAttemptsRepo,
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
  attempts: AuthAttemptsRepo;
  hasher: PasswordHasher;
  config: Pick<
    Config,
    "pbkdf2Iterations" | "sessionTtlDays" | "registrationMode" | "registrationCode"
  >;
  now: () => Date;
}
