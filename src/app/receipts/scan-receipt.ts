import { todayCaracas } from "../../domain/dates";
import { usdFromVes } from "../../domain/money";
import { parseFiscalReceipt } from "../../domain/receipt";
import { err, ok, type Result } from "../../domain/result";
import type { MarketRatesRepo, RatesRepo } from "../ports";
import { resolveRate, type ResolvedRate } from "../rates/resolve-rate";

/** Turns a receipt image into its text (Workers AI in production, a fake in tests). */
export interface ReceiptOcr {
  transcribe(image: Uint8Array, mimeType: string): Promise<string>;
}

export interface ScannedReceipt {
  /** Business name below SENIAT, or null when it was not found. */
  business: string | null;
  /** Receipt date, or today when `dateFound` is false. */
  date: string;
  dateFound: boolean;
  totalVesCents: number;
  /** Rate in force on the receipt date (same precedence as any expense). */
  rate: ResolvedRate;
  totalUsdCents: number;
}

export type ScanError = { kind: "no_total" } | { kind: "no_rate"; date: string };

/** OCR → SENIAT fields → rate of the receipt's date. Errors from the OCR propagate. */
export async function scanReceipt(
  deps: { rates: RatesRepo; marketRates?: MarketRatesRepo; now: () => Date },
  ocr: ReceiptOcr,
  userId: number,
  image: Uint8Array,
  mimeType: string,
): Promise<Result<ScannedReceipt, ScanError>> {
  const today = todayCaracas(deps.now());
  const text = await ocr.transcribe(image, mimeType);
  const r = parseFiscalReceipt(text, today);
  if (!r.totalCents) return err({ kind: "no_total" });
  const date = r.date ?? today;
  const rate = await resolveRate(deps.rates, userId, date, null, deps.marketRates);
  if (!rate) return err({ kind: "no_rate", date });
  return ok({
    business: r.business,
    date,
    dateFound: r.date !== null,
    totalVesCents: r.totalCents,
    rate,
    totalUsdCents: usdFromVes(r.totalCents, rate.rateMilli),
  });
}
