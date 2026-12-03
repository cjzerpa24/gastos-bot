import { err, ok, type Result } from "./result";

export type Identifier = { kind: "email"; value: string } | { kind: "phone"; value: string };

export type IdentifierError = "invalid_email" | "invalid_phone";

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const E164_RE = /^\+[1-9]\d{7,14}$/;
/** Venezuelan national format: 0 + 3-digit operator/area code + 7 digits. */
const VE_NATIONAL_RE = /^0(\d{10})$/;

export function normalizeEmail(raw: string): Result<string, "invalid_email"> {
  const email = raw.replace(/\s+/g, "").toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email) || email.includes("..")) {
    return err("invalid_email");
  }
  return ok(email);
}

/**
 * Normalizes a phone number to E.164. Accepts `+584121234567`, `04121234567`
 * (normalized to +58) and, for numbers shared via Telegram contacts, `584121234567`.
 */
export function normalizePhone(
  raw: string,
  opts: { assumeInternational?: boolean } = {},
): Result<string, "invalid_phone"> {
  const compact = raw.replace(/[\s\-().]/g, "");
  let candidate = compact;
  const national = VE_NATIONAL_RE.exec(compact);
  if (national) {
    candidate = `+58${national[1] ?? ""}`;
  } else if (opts.assumeInternational && /^\d+$/.test(compact)) {
    candidate = `+${compact}`;
  }
  return E164_RE.test(candidate) ? ok(candidate) : err("invalid_phone");
}

/** Parses free text as an email (if it contains `@`) or a phone number. */
export function parseIdentifier(raw: string): Result<Identifier, IdentifierError> {
  const text = raw.trim();
  if (text.includes("@")) {
    const r = normalizeEmail(text);
    return r.ok ? ok({ kind: "email", value: r.value }) : r;
  }
  const r = normalizePhone(text);
  return r.ok ? ok({ kind: "phone", value: r.value }) : r;
}

export type PasswordError =
  "length" | "charset" | "needs_letter" | "needs_digit" | "contains_identifier";

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64;

/** Alphanumeric fragments of an identifier that a password must not contain. */
function identifierFragments(id: Identifier): string[] {
  const fragments: string[] = [];
  if (id.kind === "email") {
    const [local = ""] = id.value.split("@");
    fragments.push(id.value.replace(/[^a-z0-9]/g, ""), local.replace(/[^a-z0-9]/g, ""));
  } else {
    const digits = id.value.replace(/\D/g, "");
    fragments.push(digits);
    if (digits.startsWith("58")) fragments.push(`0${digits.slice(2)}`, digits.slice(2));
  }
  // Very short fragments (e.g. a 2-letter email local part) would make too many passwords invalid.
  return fragments.filter((f) => f.length >= 4);
}

export function validatePassword(
  password: string,
  identifier?: Identifier,
): Result<string, PasswordError> {
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) return err("length");
  if (!/^[A-Za-z0-9]+$/.test(password)) return err("charset");
  if (!/[A-Za-z]/.test(password)) return err("needs_letter");
  if (!/\d/.test(password)) return err("needs_digit");
  if (identifier) {
    const lower = password.toLowerCase();
    if (identifierFragments(identifier).some((f) => lower.includes(f))) {
      return err("contains_identifier");
    }
  }
  return ok(password);
}

/** The identifiers an account has (email first). */
export function userIdentifiers(user: {
  email: string | null;
  phone: string | null;
}): Identifier[] {
  const ids: Identifier[] = [];
  if (user.email) ids.push({ kind: "email", value: user.email });
  if (user.phone) ids.push({ kind: "phone", value: user.phone });
  return ids;
}

/** validatePassword against every identifier of the account (it may contain none of them). */
export function validatePasswordFor(
  password: string,
  identifiers: readonly Identifier[],
): Result<string, PasswordError> {
  if (!identifiers.length) return validatePassword(password);
  for (const id of identifiers) {
    const r = validatePassword(password, id);
    if (!r.ok) return r;
  }
  return ok(password);
}

/** `c***@gmail.com`, `+58412***4567`. */
export function maskIdentifier(id: Identifier): string {
  if (id.kind === "email") {
    const [local = "", domain = ""] = id.value.split("@");
    return `${local.slice(0, 1)}***@${domain}`;
  }
  const v = id.value;
  if (v.length <= 8) return `${v.slice(0, 3)}***`;
  return `${v.slice(0, 6)}***${v.slice(-4)}`;
}
