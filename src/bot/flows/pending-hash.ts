import type { PasswordHash } from "../../infra/crypto/password";

/** Narrow a hash stored in `conversations.data` (never a plaintext password). */
export function isPasswordHash(v: unknown): v is PasswordHash {
  if (v === null || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.hash === "string" && typeof o.salt === "string" && typeof o.iterations === "number"
  );
}
