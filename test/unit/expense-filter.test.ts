import { describe, expect, it } from "vitest";
import { parseExpenseFilter } from "../../src/domain/expense-filter";
import { timeSeries } from "../../src/domain/summary";

const today = "2026-12-15";
const q = (o: Record<string, string>) => new URLSearchParams(o);

describe("parseExpenseFilter", () => {
  it("defaults to the current month up to today, no other filters", () => {
    expect(parseExpenseFilter(q({}), today)).toEqual({
      ok: true,
      value: {
        from: "2026-12-01",
        to: "2026-12-15",
        category: null,
        method: null,
        status: null,
        minUsdCents: null,
        maxUsdCents: null,
      },
    });
  });

  it("parses every filter", () => {
    const r = parseExpenseFilter(
      q({
        from: "2026-11-01",
        to: "2026-11-30",
        category: " Alimentación ",
        method: "Pago Móvil",
        status: "Pendiente",
        min: "10",
        max: "1.234,50",
      }),
      today,
    );
    expect(r).toEqual({
      ok: true,
      value: {
        from: "2026-11-01",
        to: "2026-11-30",
        category: "Alimentación",
        method: "Pago Móvil",
        status: "Pendiente",
        minUsdCents: 1000,
        maxUsdCents: 123_450,
      },
    });
  });

  it("treats empty values as no filter", () => {
    const r = parseExpenseFilter(
      q({ category: "", method: " ", status: "", min: "", max: "" }),
      today,
    );
    expect(r.ok && r.value.category).toBeNull();
    expect(r.ok && r.value.minUsdCents).toBeNull();
  });

  it("rejects invalid input", () => {
    const bad = (o: Record<string, string>) => {
      const r = parseExpenseFilter(q(o), today);
      return r.ok ? null : r.error;
    };
    expect(bad({ from: "15/11/2026" })).toBe("date");
    expect(bad({ from: "2026-02-30" })).toBe("date");
    expect(bad({ from: "2026-12-10", to: "2026-12-01" })).toBe("range");
    expect(bad({ from: "2025-01-01", to: "2026-12-01" })).toBe("range");
    expect(bad({ status: "Pagada" })).toBe("status");
    expect(bad({ min: "abc" })).toBe("amount");
    expect(bad({ min: "50", max: "10" })).toBe("amount");
    expect(bad({ category: "x".repeat(81) })).toBe("text");
  });
});

describe("timeSeries", () => {
  const row = (spentOn: string, usd: number, status = "Pagado" as const) => ({
    spentOn,
    status,
    amountUsdCents: usd,
  });

  it("fills every day of a short range, skipping voided rows", () => {
    const s = timeSeries(
      [
        row("2026-12-01", 100),
        row("2026-12-03", 50),
        row("2026-12-03", 25),
        {
          ...row("2026-12-02", 999),
          status: "Anulado",
        },
      ],
      "2026-12-01",
      "2026-12-04",
    );
    expect(s).toEqual({
      granularity: "day",
      points: [
        { key: "2026-12-01", usdCents: 100 },
        { key: "2026-12-02", usdCents: 0 },
        { key: "2026-12-03", usdCents: 75 },
        { key: "2026-12-04", usdCents: 0 },
      ],
    });
  });

  it("groups by month when the range is longer than 62 days", () => {
    const s = timeSeries([row("2026-10-05", 10), row("2026-12-31", 5)], "2026-10-01", "2026-12-31");
    expect(s).toEqual({
      granularity: "month",
      points: [
        { key: "2026-10", usdCents: 10 },
        { key: "2026-11", usdCents: 0 },
        { key: "2026-12", usdCents: 5 },
      ],
    });
  });
});
