import { parseAmount } from "./parse-amount";

/**
 * Venezuelan fiscal receipt ("factura fiscal" printed by a SENIAT fiscal printer), read from
 * OCR text. Layout: `SENIAT`, then the business name, its RIF and address; `FECHA: dd-mm-aaaa`;
 * the items; `SUBTTL`, `IVA`…, `TOTAL Bs 1.160,00` (or `TOTAL A PAGAR` when IGTF applies).
 */
export interface FiscalReceipt {
  /** Business name: the first useful line below `SENIAT`. */
  business: string | null;
  /** `FECHA`, as YYYY-MM-DD (null if missing, invalid or in the future). */
  date: string | null;
  /** `TOTAL` in Bs. cents. */
  totalCents: number | null;
}

export const MAX_BUSINESS_NAME = 100;

/** OCR/markdown noise: `**TOTAL**`, `| FECHA |`, `# SENIAT`. */
function cleanLine(line: string): string {
  return line
    .replace(/[*_`#|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const KEYWORD_LINE = /^(FECHA|HORA|FACTURA|TOTAL|SUBTTL|CAJA|CAJERO|NRO|N°)\b/i;
const RIF_LINE = /^(R\.?\s*I\.?\s*F\.?|[VEJGP]\s*-?\s*\d{6,})/i;

function findBusiness(lines: string[]): string | null {
  const i = lines.findIndex((l) => /\bSENIAT\b/i.test(l));
  if (i < 0) return null;
  // The name may share the SENIAT line; otherwise it is one of the next lines.
  for (const l of lines.slice(i, i + 4)) {
    const name = l.replace(/\bSENIAT\b/gi, "").trim();
    if (!name || RIF_LINE.test(name) || KEYWORD_LINE.test(name)) continue;
    if (!/[A-Za-zÁÉÍÓÚÑáéíóúñ]{2}/.test(name)) continue;
    return name.slice(0, MAX_BUSINESS_NAME).trim();
  }
  return null;
}

function isoDate(d: number, m: number, y: number): string | null {
  const year = y < 100 ? 2000 + y : y;
  const date = new Date(Date.UTC(year, m - 1, d));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

const DATE_RE = /(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4}|\d{2})(?!\d)/;

function findDate(lines: string[], today: string): string | null {
  const fecha = lines.findIndex((l) => /\bFECHA\b/i.test(l));
  // The FECHA line (or the next one, when the value wraps); otherwise any date in the text.
  const candidates = fecha >= 0 ? [lines[fecha] ?? "", lines[fecha + 1] ?? ""] : lines;
  for (const l of candidates) {
    const m = DATE_RE.exec(l);
    if (!m) continue;
    const iso = isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso && iso <= today) return iso;
  }
  return null;
}

/** Last money-looking number of a line: `1.160,00`, `1160,00`, `1,160.00`, `85`. */
const MONEY_RE = /\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?/g;

function lastAmount(line: string): number | null {
  const matches = line.replace(/%/g, " % ").match(MONEY_RE);
  const raw = matches?.at(-1);
  if (!raw) return null;
  const r = parseAmount(raw);
  return r.ok ? r.value : null;
}

const NOT_THE_TOTAL = /SUB|IVA|EXENT|BASE|\bB\.?I\b|IGTF|ITEM|ART[IÍ]CULO|PERCIB|DESC/i;

function findTotal(lines: string[]): number | null {
  const amountAt = (i: number): number | null => {
    const own = lastAmount((lines[i] ?? "").replace(/^.*?\bTOTAL\b/i, ""));
    return own ?? lastAmount(lines[i + 1] ?? "");
  };
  // With IGTF the amount actually paid is "TOTAL A PAGAR".
  const toPay = lines.findIndex((l) => /\bTOTAL\s+A\s+PAGAR\b/i.test(l));
  if (toPay >= 0) {
    const v = amountAt(toPay);
    if (v) return v;
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i] ?? "";
    if (/\bTOTAL\b/i.test(l) && !NOT_THE_TOTAL.test(l)) {
      const v = amountAt(i);
      if (v) return v;
    }
  }
  return null;
}

export function parseFiscalReceipt(text: string, today: string): FiscalReceipt {
  const lines = text.split(/\r?\n/).map(cleanLine).filter(Boolean);
  return {
    business: findBusiness(lines),
    date: findDate(lines, today),
    totalCents: findTotal(lines),
  };
}
