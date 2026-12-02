/**
 * Minimal structured logger. Never pass message texts, passwords or tokens here:
 * known secret-looking keys and token-shaped strings are redacted as a safety net.
 */
type Level = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

const SECRET_KEY = /pass|clave|token|secret|hash|salt|code|authorization|init_?data|text/i;
// Telegram bot tokens: 123456789:AA... ; long hex/base64 blobs.
const TOKEN_SHAPES = [/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, /\b[A-Fa-f0-9]{32,}\b/g];

export function redactString(value: string): string {
  return TOKEN_SHAPES.reduce((acc, re) => acc.replace(re, "[REDACTED]"), value);
}

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[…]";
  if (typeof value === "string") return redactString(value);
  if (value instanceof Error) {
    return { name: value.name, message: redactString(value.message) };
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SECRET_KEY.test(k) ? "[REDACTED]" : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

function emit(level: Level, msg: string, fields?: LogFields): void {
  const line = JSON.stringify({ level, msg, ...(redact(fields ?? {}) as LogFields) });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const log = {
  debug: (msg: string, fields?: LogFields) => {
    emit("debug", msg, fields);
  },
  info: (msg: string, fields?: LogFields) => {
    emit("info", msg, fields);
  },
  warn: (msg: string, fields?: LogFields) => {
    emit("warn", msg, fields);
  },
  error: (msg: string, fields?: LogFields) => {
    emit("error", msg, fields);
  },
};
