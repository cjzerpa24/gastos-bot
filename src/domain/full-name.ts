import { err, ok, type Result } from "./result";

/** Longest full name accepted, in characters (after normalizing). */
export const MAX_FULL_NAME = 60;

export type FullNameError = "length" | "charset";

/** Letters (any script, with accents), and spaces, apostrophes, hyphens or dots between them. */
const NAME_RE = /^\p{L}[\p{L}\p{M} '’.-]*$/u;

/**
 * Normalizes the user's full name: NFC, trimmed, inner whitespace collapsed to one space.
 * Only letters and the separators above; no digits, symbols or emoji.
 */
export function normalizeFullName(raw: string): Result<string, FullNameError> {
  const name = raw.normalize("NFC").replace(/\s+/g, " ").trim();
  const length = Array.from(name).length; // code points, not UTF-16 units
  if (length < 2 || length > MAX_FULL_NAME) return err("length");
  return NAME_RE.test(name) ? ok(name) : err("charset");
}
