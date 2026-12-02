import { describe, expect, it } from "vitest";
import {
  byCode,
  byName,
  CATEGORIES,
  findCategory,
  findPaymentMethod,
  findStatus,
  levenshtein,
  lookup,
  normalize,
  PAYMENT_METHODS,
  statusByCode,
  statusCode,
  suggest,
} from "../../src/domain/catalog";

const name = (r: ReturnType<typeof findCategory>) => (r.ok ? r.value.name : r.error.kind);

describe("normalize", () => {
  it("removes accents and case", () => {
    expect(normalize(" Alimentación ")).toBe("alimentacion");
    expect(normalize("TELÉFONO")).toBe("telefono");
  });
});

describe("categories", () => {
  it.each([
    ["comida", "Alimentación"],
    ["Comida", "Alimentación"],
    ["alimentación", "Alimentación"],
    ["luz", "Servicios (luz, agua, internet)"],
    ["teléfono", "Servicios (luz, agua, internet)"],
    ["alim", "Alimentación"],
    ["farm", "Salud"],
    ["otros", "Otros"],
    ["viaje", "Viajes"],
  ])("%s → %s", (raw, expected) => {
    expect(name(findCategory(raw))).toBe(expected);
  });

  it("reports ambiguous prefixes and unknown values", () => {
    const amb = findCategory("t"); // taxi, telefono, tech, trabajo, transporte...
    expect(amb.ok).toBe(false);
    expect(!amb.ok && amb.error.kind).toBe("ambiguous");
    expect(name(findCategory("zzz"))).toBe("unknown");
    expect(name(findCategory(""))).toBe("unknown");
  });

  it("matches the full canonical name", () => {
    expect(name(lookup(CATEGORIES, "Viajes"))).toBe("Viajes");
  });

  it("suggests close aliases for typos", () => {
    const r = findCategory("comdia");
    expect(!r.ok && r.error.kind === "unknown" && r.error.suggestions.map((e) => e.name)).toEqual([
      "Alimentación",
    ]);
  });
});

describe("payment methods", () => {
  it("resolves @efectivo by currency", () => {
    const usd = findPaymentMethod("efectivo", "USD");
    const ves = findPaymentMethod("Efectivo", "VES");
    expect(usd.ok && usd.value.name).toBe("Efectivo USD");
    expect(ves.ok && ves.value.name).toBe("Efectivo VES");
  });

  it.each([
    ["pm", "Pago Móvil"],
    ["cash", "Efectivo USD"],
    ["zelle", "Zelle"],
    ["tdc", "Tarjeta de crédito"],
    ["transf", "Transferencia VES"],
    ["usdt", "Binance / USDT"],
    ["wire", "Transferencia internacional"],
  ])("%s → %s", (raw, expected) => {
    const r = findPaymentMethod(raw, "USD");
    expect(r.ok && r.value.name).toBe(expected);
  });

  it("efectivo prefix without currency rule is ambiguous", () => {
    const r = lookup(PAYMENT_METHODS, "efectivo");
    expect(!r.ok && r.error.kind).toBe("ambiguous");
  });
});

describe("statuses", () => {
  it("parses statuses and codes", () => {
    expect(findStatus("pendiente")).toEqual({ ok: true, value: "Pendiente" });
    expect(findStatus("anul")).toEqual({ ok: true, value: "Anulado" });
    expect(findStatus("pa").ok).toBe(false); // pagado / parcial
    expect(statusCode("Parcial")).toBe("s3");
    expect(statusByCode("s4")).toBe("Anulado");
    expect(statusByCode("x1")).toBeUndefined();
  });
});

describe("helpers", () => {
  it("computes Levenshtein distance", () => {
    expect(levenshtein("kitten", "sitting")).toBe(3);
    expect(levenshtein("", "abc")).toBe(3);
    expect(levenshtein("same", "same")).toBe(0);
  });

  it("finds entries by code and name; codes are short and unique", () => {
    expect(byCode(CATEGORIES, "c3")?.name).toBe("Alimentación");
    expect(byName(PAYMENT_METHODS, "Zelle")?.code).toBe("m7");
    const codes = [...CATEGORIES, ...PAYMENT_METHODS].map((e) => e.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(suggest(PAYMENT_METHODS, "zele").map((e) => e.name)).toEqual(["Zelle"]);
  });
});
