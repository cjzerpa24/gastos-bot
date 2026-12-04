import { DEFAULT_RATE_SUSPICIOUS_PCT } from "./domain/market-rates";

/** Bindings, vars and secrets available to the Worker. */
export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  /** Workers AI, for reading receipt photos (PLAN 6.4). */
  AI?: Ai;
  // secrets
  BOT_TOKEN: string;
  WEBHOOK_SECRET: string;
  REGISTRATION_CODE?: string;
  /** MontosVE API key for the daily market rates (PLAN 6.2). Optional: without it, no fetch. */
  MONTOSVE_API_KEY?: string;
  // vars
  /** Telegram user id that receives operational alerts (PLAN 8.2.3). Optional. */
  ADMIN_TELEGRAM_ID?: string;
  /** Max daily move (%) of a downloaded rate before it is discarded (PLAN 8.5). Default 25. */
  RATE_SUSPICIOUS_PCT?: string;
  /** Workers AI model for receipt OCR (PLAN 8.6.1). Default: the one in src/infra/workers-ai-ocr.ts. */
  OCR_MODEL?: string;
  /** Receipt reads per user and day (PLAN 8.6.3). Default 15. */
  OCR_DAILY_LIMIT_PER_USER?: string;
  REGISTRATION_MODE: string;
  PBKDF2_ITERATIONS: string;
  SESSION_TTL_DAYS: string;
  TZ_NAME: string;
}

export interface Config {
  registrationMode: "invite" | "open";
  registrationCode: string | undefined;
  pbkdf2Iterations: number;
  sessionTtlDays: number;
  adminTelegramId: number | null;
  rateSuspiciousPct: number;
  ocrDailyLimitPerUser: number;
}

const MAX_PBKDF2_ITERATIONS = 100_000;

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function readConfig(env: Env): Config {
  return {
    registrationMode: env.REGISTRATION_MODE === "open" ? "open" : "invite",
    registrationCode: env.REGISTRATION_CODE,
    pbkdf2Iterations: Math.min(
      positiveInt(env.PBKDF2_ITERATIONS, MAX_PBKDF2_ITERATIONS),
      MAX_PBKDF2_ITERATIONS,
    ),
    sessionTtlDays: positiveInt(env.SESSION_TTL_DAYS, 30),
    ocrDailyLimitPerUser: positiveInt(env.OCR_DAILY_LIMIT_PER_USER, 15),
    rateSuspiciousPct: positiveInt(env.RATE_SUSPICIOUS_PCT, DEFAULT_RATE_SUSPICIOUS_PCT),
    adminTelegramId: env.ADMIN_TELEGRAM_ID ? positiveInt(env.ADMIN_TELEGRAM_ID, 0) || null : null,
  };
}
