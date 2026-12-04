import { describe, expect, it } from "vitest";
import { percentChange, summarize, type SummaryInputRow } from "../../src/domain/summary";

const row = (o: Partial<SummaryInputRow>): SummaryInputRow => ({
  category: "Alimentación",
  paymentMethod: "Pago Móvil",
  status: "Pagado",
  amountUsdCents: 1000,
  amountVesCents: 305_000,
  ...o,
});

describe("summarize", () => {
  it("aggregates totals, categories, methods and pending", () => {
    const s = summarize([
      row({}),
      row({
        category: "Salud",
        amountUsdCents: 3000,
        amountVesCents: 915_000,
        paymentMethod: "Zelle",
      }),
      row({
        status: "Pendiente",
        amountUsdCents: 500,
        amountVesCents: null,
        paymentMethod: "Zelle",
      }),
      row({ status: "Parcial", amountUsdCents: 500, amountVesCents: 152_500 }),
      row({ status: "Anulado", amountUsdCents: 99_999 }),
    ]);
    expect(s.count).toBe(4);
    expect(s.voided).toBe(1);
    expect(s.totalUsdCents).toBe(5000);
    expect(s.totalVesCents).toBe(1_372_500);
    expect(s.byCategory).toEqual([
      { name: "Salud", usdCents: 3000, count: 1, pct: 60 },
      { name: "Alimentación", usdCents: 2000, count: 3, pct: 40 },
    ]);
    expect(s.byMethod.map((b) => [b.name, b.usdCents])).toEqual([
      ["Zelle", 3500],
      ["Pago Móvil", 1500],
    ]);
    expect(s.pending).toEqual({ count: 2, usdCents: 1000 });
    expect(s.withoutVes).toBe(1);
  });

  it("handles an empty month", () => {
    const s = summarize([]);
    expect(s).toMatchObject({ count: 0, totalUsdCents: 0, byCategory: [], withoutVes: 0 });
    expect(summarize([row({ amountUsdCents: null })]).byCategory[0]?.pct).toBe(0);
  });

  it("sorts ties by name", () => {
    const s = summarize([row({ category: "B" }), row({ category: "A" })]);
    expect(s.byCategory.map((b) => b.name)).toEqual(["A", "B"]);
  });
});

describe("percentChange", () => {
  it("computes rounded change", () => {
    expect(percentChange(112, 100)).toBe(12);
    expect(percentChange(50, 100)).toBe(-50);
    expect(percentChange(10, 0)).toBeNull();
  });
});

describe("summarize: rate sources", () => {
  it("counts BCV and own rates, never voided or unknown ones", () => {
    const s = summarize([
      row({ rateSource: "bcv" }),
      row({ rateSource: "bcv" }),
      row({ rateSource: "exact" }),
      row({ rateSource: "recent" }),
      row({ rateSource: "explicit" }),
      row({ rateSource: "bcv", status: "Anulado" }),
      row({ rateSource: null }),
      row({}),
    ]);
    expect(s.rateSources).toEqual({ bcv: 2, own: 3 });
  });
});
