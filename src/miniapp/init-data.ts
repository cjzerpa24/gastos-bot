import { err, ok, type Result } from "../domain/result";
import { timingSafeEqual } from "../infra/crypto/password";

/** Telegram Mini App `initData` validation (core.telegram.org/bots/webapps). */

export const MAX_AGE_SECONDS = 24 * 60 * 60;

export interface InitData {
  telegramUserId: number;
  authDate: number;
}

export type InitDataError = "missing" | "bad_hash" | "expired" | "no_user";

const enc = new TextEncoder();

async function hmac(key: Uint8Array, data: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** `key=value` lines sorted by key, excluding `hash`. */
export function dataCheckString(params: URLSearchParams): string {
  return [...params.entries()]
    .filter(([k]) => k !== "hash")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
}

/** hash = HMAC_SHA256(key = HMAC_SHA256(key="WebAppData", msg=BOT_TOKEN), msg = data_check_string) */
export async function signInitData(params: URLSearchParams, botToken: string): Promise<string> {
  const secret = await hmac(enc.encode("WebAppData"), botToken);
  return toHex(await hmac(secret, dataCheckString(params)));
}

export async function validateInitData(
  raw: string,
  botToken: string,
  now: Date,
): Promise<Result<InitData, InitDataError>> {
  if (!raw) return err("missing");
  const params = new URLSearchParams(raw);
  const given = hexToBytes(params.get("hash") ?? "");
  if (!given) return err("bad_hash");
  const expected = hexToBytes(await signInitData(params, botToken));
  if (!expected || !timingSafeEqual(given, expected)) return err("bad_hash");

  const authDate = Number(params.get("auth_date"));
  const age = now.getTime() / 1000 - authDate;
  if (!Number.isFinite(authDate) || age > MAX_AGE_SECONDS || age < -300) return err("expired");

  try {
    const user = JSON.parse(params.get("user") ?? "null") as { id?: unknown } | null;
    if (typeof user?.id !== "number") return err("no_user");
    return ok({ telegramUserId: user.id, authDate });
  } catch {
    return err("no_user");
  }
}
