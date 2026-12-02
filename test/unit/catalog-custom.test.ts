import { describe, expect, it } from "vitest";
import {
  BASE_CATALOG,
  buildCatalog,
  CATEGORIES,
  customEntry,
  findCategory,
  findPaymentMethod,
  isCustomCode,
  PAYMENT_METHODS,
  validateCatalogName,
} from "../../src/domain/catalog";
import { parseExpense } from "../../src/domain/parse-expense";

const now = new Date("2026-12-02T15:00:00Z");

describe("customEntry", () => {
  it("builds a stable code and a compact alias", () => {
    expect(customEntry("category", 7, "Mascotas")).toEqual({
      code: "uc7",
      name: "Mascotas",
      aliases: ["mascotas"],
    });
    expect(customEntry("method", 3, "Cuenta Ahorro Mercantil")).toEqual({
      code: "um3",
      name: "Cuenta Ahorro Mercantil",
      aliases: ["cuentaahorromercantil"],
    });
    expect(isCustomCode("uc7")).toBe(true);
    expect(isCustomCode("c7")).toBe(false);
  });
});

describe("buildCatalog", () => {
  it("returns the base lists when there is nothing custom", () => {
    expect(buildCatalog([], [])).toEqual(BASE_CATALOG);
  });

  it("hides base items and appends custom items per kind", () => {
    const c = buildCatalog(
      [
        { id: 1, kind: "category", name: "Mascotas" },
        { id: 2, kind: "method", name: "Kontigo" },
      ],
      ["c10", "m9"],
    );
    expect(c.categories.map((e) => e.code)).not.toContain("c10");
    expect(c.categories.at(-1)).toEqual(customEntry("category", 1, "Mascotas"));
    expect(c.categories).toHaveLength(CATEGORIES.length);
    expect(c.methods.map((e) => e.code)).not.toContain("m9");
    expect(c.methods.at(-1)?.code).toBe("um2");
  });
});

describe("lookups with a user catalog", () => {
  const catalog = buildCatalog(
    [
      { id: 1, kind: "category", name: "Mascotas" },
      { id: 2, kind: "method", name: "Kontigo" },
    ],
    ["c10", "m1"],
  );

  it("resolves custom items by name, alias and unique prefix", () => {
    expect(findCategory("mascotas", catalog)).toMatchObject({ ok: true, value: { code: "uc1" } });
    expect(findCategory("Masc", catalog)).toMatchObject({ ok: true, value: { code: "uc1" } });
    expect(findPaymentMethod("kontigo", "USD", catalog)).toMatchObject({
      ok: true,
      value: { code: "um2" },
    });
  });

  it("does not resolve hidden items", () => {
    expect(findCategory("viajes", catalog).ok).toBe(false);
    expect(findCategory("viajes").ok).toBe(true); // base catalog by default
  });

  it("@efectivo falls back to a normal lookup when the cash method is hidden", () => {
    expect(findPaymentMethod("efectivo", "VES", catalog)).toMatchObject({
      ok: true,
      value: { code: "m2" },
    });
    // m1 hidden: "efectivo" in USD is not Efectivo USD; only Efectivo VES matches by prefix.
    expect(findPaymentMethod("efectivo", "USD", catalog)).toMatchObject({
      ok: true,
      value: { code: "m2" },
    });
  });

  it("parseExpense uses the catalog passed in the options", () => {
    const r = parseExpense("10 usd croquetas #mascotas @kontigo", now, "2026-12-02", {
      requireCategoryAndMethod: true,
      catalog,
    });
    expect(r).toMatchObject({
      ok: true,
      value: { category: { name: "Mascotas" }, method: { name: "Kontigo" } },
    });
    const hidden = parseExpense("10 usd hotel #viajes @pm", now, "2026-12-02", {
      requireCategoryAndMethod: true,
      catalog,
    });
    expect(hidden).toMatchObject({ ok: false, error: { kind: "category" } });
  });
});

describe("validateCatalogName", () => {
  const catalog = buildCatalog([{ id: 1, kind: "category", name: "Mascotas" }], ["c10"]);

  it("accepts and trims a new name", () => {
    expect(validateCatalogName("  Gastos   médicos ", "category", catalog)).toEqual({
      ok: true,
      value: "Gastos médicos",
    });
    expect(validateCatalogName("Cashea", "method", catalog)).toEqual({ ok: true, value: "Cashea" });
  });

  it("rejects bad length and characters", () => {
    expect(validateCatalogName("a", "category", catalog)).toEqual({
      ok: false,
      error: { kind: "length" },
    });
    expect(validateCatalogName("x".repeat(41), "category", catalog)).toMatchObject({
      ok: false,
      error: { kind: "length" },
    });
    expect(validateCatalogName("#mascotas", "category", catalog)).toEqual({
      ok: false,
      error: { kind: "chars" },
    });
    expect(validateCatalogName("<b>hola</b>", "category", catalog)).toMatchObject({
      ok: false,
      error: { kind: "chars" },
    });
  });

  it("rejects names that clash with an existing item, hidden base items included", () => {
    expect(validateCatalogName("mascotas", "category", catalog)).toEqual({
      ok: false,
      error: { kind: "duplicate", existing: "Mascotas", hidden: false },
    });
    expect(validateCatalogName("Comida", "category", catalog)).toEqual({
      ok: false,
      error: { kind: "duplicate", existing: "Alimentación", hidden: false },
    });
    expect(validateCatalogName("Viajes", "category", catalog)).toEqual({
      ok: false,
      error: { kind: "duplicate", existing: "Viajes", hidden: true },
    });
    expect(validateCatalogName("Efectivo", "method", catalog)).toMatchObject({
      ok: false,
      error: { kind: "duplicate" },
    });
    expect(validateCatalogName("Pago movil", "method", catalog)).toMatchObject({
      ok: false,
      error: { kind: "duplicate", existing: PAYMENT_METHODS[2]?.name },
    });
  });
});
