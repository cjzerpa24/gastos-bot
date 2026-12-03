import { describe, expect, it } from "vitest";
import { parseFiscalReceipt } from "../../src/domain/receipt";

const today = "2026-12-15";

const typical = `SENIAT
FARMATODO, C.A.
RIF: J-00030967-7
AV. FRANCISCO DE MIRANDA, CARACAS
FACTURA: 00012345
FECHA: 03-12-2026   HORA: 14:35
ACETAMINOFEN 500MG (E)     BS 350,00
CEPILLO DENTAL (G)         BS 810,00
SUBTTL                     BS 1.160,00
EXENTO                     BS 350,00
BI G16,00%                 BS 698,28
IVA G16,00%                BS 111,72
TOTAL                      BS 1.160,00
EFECTIVO 1                 BS 1.160,00
MH Z1F0012345`;

describe("parseFiscalReceipt", () => {
  it("reads business (below SENIAT), FECHA and TOTAL from a typical receipt", () => {
    expect(parseFiscalReceipt(typical, today)).toEqual({
      business: "FARMATODO, C.A.",
      date: "2026-12-03",
      totalCents: 116_000,
    });
  });

  it("uses TOTAL A PAGAR when IGTF is added", () => {
    const text = `SENIAT
PANADERIA LA FLOR DEL TRIGO
RIF J-12345678-9
FECHA 01/12/2026
SUBTTL BS 100,00
TOTAL BS 100,00
IGTF 3,00% BS 3,00
TOTAL A PAGAR BS 103,00`;
    expect(parseFiscalReceipt(text, today)).toMatchObject({ totalCents: 10_300 });
  });

  it("tolerates markdown, a RIF before the name, two-digit years and wrapped values", () => {
    const text = `**SENIAT**
R.I.F. J-40000000-1
| Inversiones El Sol 2020 |
Fecha:
14.12.26
Hora: 10:01
**TOTAL**
Bs. 12.500,50`;
    expect(parseFiscalReceipt(text, today)).toEqual({
      business: "Inversiones El Sol 2020",
      date: "2026-12-14",
      totalCents: 1_250_050,
    });
  });

  it("accepts a name on the same line as SENIAT and dot decimals", () => {
    expect(
      parseFiscalReceipt("SENIAT  BODEGON MAX\nFECHA 2/12/2026\nTOTAL 1,234.56", today),
    ).toEqual({ business: "BODEGON MAX", date: "2026-12-02", totalCents: 123_456 });
  });

  it("returns nulls for what it cannot find", () => {
    expect(parseFiscalReceipt("hola\nmundo", today)).toEqual({
      business: null,
      date: null,
      totalCents: null,
    });
    // SENIAT followed only by RIF/number lines; TOTAL without an amount.
    expect(parseFiscalReceipt("SENIAT\nJ-123456789\n12345\nTOTAL\nGRACIAS", today)).toEqual({
      business: null,
      date: null,
      totalCents: null,
    });
  });

  it("rejects impossible and future dates, falling back to another date in the text", () => {
    expect(parseFiscalReceipt("FECHA: 31-02-2026\nTOTAL 5,00", today).date).toBeNull();
    expect(parseFiscalReceipt("FECHA: 20-12-2026", today).date).toBeNull();
    expect(parseFiscalReceipt("Caracas 05/12/2026\nTOTAL 5", today).date).toBe("2026-12-05");
  });

  it("ignores SUBTOTAL, IVA and IGTF lines and keeps the last real TOTAL", () => {
    const text = "SUBTOTAL 90,00\nTOTAL IVA 10,00\nTOTAL 100,00\nTOTAL IGTF 3,00";
    expect(parseFiscalReceipt(text, today).totalCents).toBe(10_000);
  });

  it("cuts very long business names", () => {
    const r = parseFiscalReceipt(`SENIAT\n${"A".repeat(150)}`, today);
    expect(r.business).toHaveLength(100);
  });
});
