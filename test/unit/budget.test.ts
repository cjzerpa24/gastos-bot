import { describe, expect, it } from "vitest";
import {
  budgetAlertMessage,
  budgetIcon,
  budgetLineText,
  budgetLines,
  budgetSummaryLine,
  budgetPercent,
  crossedThreshold,
  parseBudgetAmount,
  parseBudgetArgs,
  progressBar,
} from "../../src/domain/budget";
import { BASE_CATALOG, buildCatalog } from "../../src/domain/catalog";

describe("budgetPercent / crossedThreshold", () => {
  it("floors the percentage", () => {
    expect(budgetPercent(23_999, 30_000)).toBe(79);
    expect(budgetPercent(24_000, 30_000)).toBe(80);
    expect(budgetPercent(45_000, 30_000)).toBe(150);
  });

  it("returns the highest threshold crossed by this expense, only once", () => {
    const limit = 30_000; // $300
    expect(crossedThreshold(0, 23_999, limit)).toBeNull();
    expect(crossedThreshold(23_000, 24_000, limit)).toBe(80);
    expect(crossedThreshold(24_000, 25_000, limit)).toBeNull(); // already past 80 %
    expect(crossedThreshold(25_000, 30_000, limit)).toBe(100);
    expect(crossedThreshold(10_000, 40_000, limit)).toBe(100); // jumps both: report 100
    expect(crossedThreshold(30_000, 31_000, limit)).toBeNull();
    // Exact integer boundaries with odd limits: 80 % of $0.07 is 5.6 cents.
    expect(crossedThreshold(5, 6, 7)).toBe(80);
    expect(crossedThreshold(0, 5, 7)).toBeNull();
  });
});

describe("bar, icon and texts", () => {
  it("draws a 10-cell bar capped at 100 %", () => {
    expect(progressBar(0)).toBe("░░░░░░░░░░");
    expect(progressBar(45)).toBe("▓▓▓▓░░░░░░");
    expect(progressBar(250)).toBe("▓▓▓▓▓▓▓▓▓▓");
    expect(progressBar(-5)).toBe("░░░░░░░░░░");
  });

  it("colors by level", () => {
    expect(budgetIcon(79)).toBe("🟢");
    expect(budgetIcon(80)).toBe("🟡");
    expect(budgetIcon(100)).toBe("🔴");
  });

  it("formats a line and the alerts", () => {
    expect(
      budgetLineText({ category: "Alimentación", limitCents: 30_000, spentCents: 12_000 }),
    ).toBe("🟢 Alimentación\n   ▓▓▓▓░░░░░░ 40 % · $120.00 de $300.00 · quedan $180.00");
    expect(budgetLineText({ category: "Salud", limitCents: 10_000, spentCents: 12_550 })).toContain(
      "🔴 Salud\n   ▓▓▓▓▓▓▓▓▓▓ 125 % · $125.50 de $100.00 · te pasaste $25.50",
    );
    const base = { category: "Alimentación", limitCents: 30_000, month: "2026-12" };
    expect(budgetAlertMessage({ ...base, spentCents: 24_500, threshold: 80 })).toBe(
      "🟡 Vas por el 80 % del presupuesto de Alimentación de diciembre: $245.00 de $300.00 (81 %).",
    );
    expect(budgetAlertMessage({ ...base, spentCents: 31_000, threshold: 100 })).toBe(
      "🔴 Llegaste al presupuesto de Alimentación de diciembre: $310.00 de $300.00 (103 %).",
    );
  });
});

describe("parseBudgetAmount", () => {
  it("reads dollars in several spellings", () => {
    expect(parseBudgetAmount("300")).toEqual({ ok: true, value: 30_000 });
    expect(parseBudgetAmount("$300")).toEqual({ ok: true, value: 30_000 });
    expect(parseBudgetAmount("300$")).toEqual({ ok: true, value: 30_000 });
    expect(parseBudgetAmount("300usd")).toEqual({ ok: true, value: 30_000 });
    expect(parseBudgetAmount("1.500,50")).toEqual({ ok: true, value: 150_050 });
    expect(parseBudgetAmount("0")).toEqual({ ok: true, value: 0 });
    expect(parseBudgetAmount("0,00")).toEqual({ ok: true, value: 0 });
  });

  it("rejects bolivars and garbage", () => {
    expect(parseBudgetAmount("300bs")).toEqual({ ok: false, error: "usd_only" });
    expect(parseBudgetAmount("mucho")).toEqual({ ok: false, error: "invalid" });
    expect(parseBudgetAmount("-5")).toEqual({ ok: false, error: "invalid" });
  });
});

describe("parseBudgetArgs", () => {
  const c = BASE_CATALOG;

  it("sets a budget with the amount first or last", () => {
    const a = parseBudgetArgs("comida 300", c);
    expect(a).toMatchObject({ ok: true, value: { action: "set", amountCents: 30_000 } });
    expect(a.ok && a.value.action === "set" && a.value.category.name).toBe("Alimentación");
    expect(parseBudgetArgs("300 comida", c)).toMatchObject({
      ok: true,
      value: { action: "set", amountCents: 30_000 },
    });
    expect(parseBudgetArgs("Transporte / Vehículo 120 usd", c)).toMatchObject({
      ok: true,
      value: { action: "set", category: { code: "c4" }, amountCents: 12_000 },
    });
  });

  it("removes with 0 or with borrar/quitar", () => {
    expect(parseBudgetArgs("comida 0", c)).toMatchObject({
      ok: true,
      value: { action: "remove", category: { code: "c3" } },
    });
    expect(parseBudgetArgs("quitar salud", c)).toMatchObject({
      ok: true,
      value: { action: "remove", category: { code: "c5" }, name: "salud" },
    });
    // A category that no longer exists is still removable by name.
    expect(parseBudgetArgs("borrar Mascotas", c)).toEqual({
      ok: true,
      value: { action: "remove", category: null, name: "Mascotas" },
    });
  });

  it("uses the user's own categories", () => {
    const own = buildCatalog([{ id: 7, kind: "category", name: "Mascotas" }], []);
    expect(parseBudgetArgs("mascotas 50", own)).toMatchObject({
      ok: true,
      value: { action: "set", category: { code: "uc7" }, amountCents: 5_000 },
    });
  });

  it("explains what is wrong", () => {
    expect(parseBudgetArgs("", c)).toEqual({ ok: false, error: { kind: "missing" } });
    expect(parseBudgetArgs("comida", c)).toEqual({ ok: false, error: { kind: "missing" } });
    expect(parseBudgetArgs("300", c)).toEqual({ ok: false, error: { kind: "missing" } });
    expect(parseBudgetArgs("borrar", c)).toEqual({ ok: false, error: { kind: "missing" } });
    expect(parseBudgetArgs("comida 300 bs", c)).toEqual({ ok: false, error: { kind: "usd_only" } });
    expect(parseBudgetArgs("comida 300bs", c)).toEqual({ ok: false, error: { kind: "usd_only" } });
    expect(parseBudgetArgs("comida 3x", c)).toEqual({
      ok: false,
      error: { kind: "invalid_amount" },
    });
    expect(parseBudgetArgs("comida 2000000", c)).toEqual({
      ok: false,
      error: { kind: "too_large" },
    });
    expect(parseBudgetArgs("zzzz 300", c)).toMatchObject({
      ok: false,
      error: { kind: "category", error: { kind: "unknown" } },
    });
  });
});

describe("budgetLines / budgetSummaryLine", () => {
  const row = (category: string, usd: number | null, status: "Pagado" | "Anulado" = "Pagado") => ({
    category,
    paymentMethod: "Zelle",
    status,
    amountUsdCents: usd,
    amountVesCents: null,
  });

  it("sums non-voided rows per budgeted category, most used first", () => {
    const rows = [
      row("Salud", 4_500),
      row("Alimentación", 10_000),
      row("Alimentación", 99_000, "Anulado"),
      row("Alimentación", null),
      row("Viajes", 1),
    ];
    expect(budgetLines([], rows)).toEqual([]);
    expect(
      budgetLines(
        [
          { category: "Alimentación", amountUsdCents: 30_000 },
          { category: "Ropa y cuidado personal", amountUsdCents: 5_000 },
          { category: "Salud", amountUsdCents: 5_000 },
          { category: "Otros", amountUsdCents: 5_000 },
        ],
        rows,
      ),
    ).toEqual([
      { category: "Salud", limitCents: 5_000, spentCents: 4_500 },
      { category: "Alimentación", limitCents: 30_000, spentCents: 10_000 },
      { category: "Otros", limitCents: 5_000, spentCents: 0 },
      { category: "Ropa y cuidado personal", limitCents: 5_000, spentCents: 0 },
    ]);
  });

  it("formats the /resumen line", () => {
    expect(
      budgetSummaryLine({ category: "Alimentación", limitCents: 30_000, spentCents: 24_500 }),
    ).toBe("• 🟡 Alimentación  $245.00 de $300.00 (81 %)");
  });
});
