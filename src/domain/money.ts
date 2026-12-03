/** Money is always integer cents; rates are VES per 1 USD × 1000 (`rate_milli`). */

export type Currency = "USD" | "VES";

export function usdFromVes(vesCents: number, rateMilli: number): number {
  return Math.round((vesCents * 1000) / rateMilli);
}

export function vesFromUsd(usdCents: number, rateMilli: number): number {
  return Math.round((usdCents * rateMilli) / 1000);
}

/** Groups the integer part with `sep` every 3 digits. */
function group(intPart: string, sep: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

function split(cents: number): { sign: string; int: string; dec: string } {
  const abs = Math.abs(Math.trunc(cents));
  return {
    sign: cents < 0 ? "-" : "",
    int: String(Math.floor(abs / 100)),
    dec: String(abs % 100).padStart(2, "0"),
  };
}

/** `$1,234.56` */
export function formatUsd(cents: number): string {
  const { sign, int, dec } = split(cents);
  return `${sign}$${group(int, ",")}.${dec}`;
}

/** `Bs. 1.234,56` */
export function formatVes(cents: number): string {
  const { sign, int, dec } = split(cents);
  return `${sign}Bs. ${group(int, ".")},${dec}`;
}

export function formatMoney(cents: number, currency: Currency): string {
  return currency === "USD" ? formatUsd(cents) : formatVes(cents);
}

/** `305,00` / `305,125` — at least two decimals, three when needed. */
export function formatRate(rateMilli: number): string {
  const int = Math.floor(rateMilli / 1000);
  const frac = String(rateMilli % 1000).padStart(3, "0");
  const dec = frac.endsWith("0") ? frac.slice(0, 2) : frac;
  return `${group(String(int), ".")},${dec}`;
}

/** Plain decimal with a dot, for CSV: `1234.56`. */
export function centsToDecimal(cents: number): string {
  const { sign, int, dec } = split(cents);
  return `${sign}${int}.${dec}`;
}

export function milliToDecimal(milli: number): string {
  return `${Math.floor(milli / 1000)}.${String(milli % 1000).padStart(3, "0")}`;
}
