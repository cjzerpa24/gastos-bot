import { err, ok, type Result } from "./result";

export type AmountError = "invalid" | "zero" | "negative" | "too_many_decimals";

/** First group 1–3 digits, the rest exactly 3. */
function checkThousands(parts: string[]): boolean {
  return parts.every((p, i) => (i === 0 ? /^\d{1,3}$/.test(p) : /^\d{3}$/.test(p)));
}

/**
 * Parses a decimal written with `.`/`,` separators (PLAN §5) into an integer scaled by
 * 10^maxDecimals, without ever going through floats.
 * - Both `.` and `,`: the last one is the decimal separator, the other is thousands.
 * - Only `,`: decimal.
 * - Only `.`: thousands if every group after the first has exactly 3 digits, else decimal.
 */
export function parseScaled(raw: string, maxDecimals: number): Result<number, AmountError> {
  let text = raw.trim();
  if (text.startsWith("-")) return err("negative");
  if (text.startsWith("+")) text = text.slice(1);
  if (!/^[\d.,]+$/.test(text) || !/\d/.test(text)) return err("invalid");

  const hasDot = text.includes(".");
  const hasComma = text.includes(",");
  let intPart: string;
  let decPart = "";

  if (hasDot && hasComma) {
    const decSep = text.lastIndexOf(".") > text.lastIndexOf(",") ? "." : ",";
    const thouSep = decSep === "." ? "," : ".";
    const idx = text.lastIndexOf(decSep);
    const before = text.slice(0, idx);
    decPart = text.slice(idx + 1);
    if (before.includes(decSep)) return err("invalid");
    const groups = before.split(thouSep);
    if (!checkThousands(groups)) return err("invalid");
    intPart = groups.join("");
  } else if (hasComma) {
    const pieces = text.split(",");
    if (pieces.length !== 2) return err("invalid");
    intPart = pieces[0] ?? "";
    decPart = pieces[1] ?? "";
    if (decPart === "") return err("invalid");
  } else if (hasDot) {
    const pieces = text.split(".");
    if (pieces.length > 1 && checkThousands(pieces)) {
      intPart = pieces.join("");
    } else if (pieces.length === 2) {
      intPart = pieces[0] ?? "";
      decPart = pieces[1] ?? "";
    } else {
      return err("invalid");
    }
  } else {
    intPart = text;
  }

  if (intPart === "") intPart = "0";
  if (!/^\d+$/.test(intPart) || (decPart !== "" && !/^\d+$/.test(decPart))) return err("invalid");
  if (decPart.length > maxDecimals) return err("too_many_decimals");
  if (intPart.length > 12) return err("invalid");

  const scaled = Number(intPart) * 10 ** maxDecimals + Number(decPart.padEnd(maxDecimals, "0"));
  if (!Number.isSafeInteger(scaled)) return err("invalid");
  if (scaled === 0) return err("zero");
  return ok(scaled);
}

/** Amount in cents (max 2 decimals, > 0). */
export function parseAmount(raw: string): Result<number, AmountError> {
  return parseScaled(raw, 2);
}

/** Exchange rate in milli (VES per USD × 1000, max 3 decimals, > 0). */
export function parseRate(raw: string): Result<number, AmountError> {
  return parseScaled(raw, 3);
}
