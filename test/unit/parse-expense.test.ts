import { describe, expect, it } from "vitest";
import { buildCatalog } from "../../src/domain/catalog";
import {
  formatAmountInput,
  looksLikeExpense,
  parseAmountInput,
  parseExpense,
  type ParsedExpense,
} from "../../src/domain/parse-expense";

const now = new Date("2026-12-02T15:00:00Z");
const today = "2026-12-02";
const parse = (text: string, require = true) =>
  parseExpense(text, now, today, { requireCategoryAndMethod: require });

function okValue(text: string, require = true): ParsedExpense {
  const r = parse(text, require);
  if (!r.ok) throw new Error(`expected ok for "${text}": ${JSON.stringify(r.error)}`);
  return r.value;
}

function errKind(text: string, require = true): string {
  const r = parse(text, require);
  if (r.ok) throw new Error(`expected error for "${text}"`);
  return r.error.kind;
}

describe("parseExpense — valid", () => {
  it("25 usd almuerzo #comida @cash", () => {
    expect(okValue("25 usd almuerzo #comida @cash")).toEqual({
      amountCents: 2500,
      currency: "USD",
      rateMilli: null,
      spentOn: today,
      category: expect.objectContaining({ name: "Alimentación" }),
      method: expect.objectContaining({ name: "Efectivo USD" }),
      categoryIssue: null,
      methodIssue: null,
      status: "Pagado",
      description: "almuerzo",
      note: null,
    });
  });

  it("12.000 bs mercado #mercado @pm", () => {
    const v = okValue("12.000 bs mercado #mercado @pm");
    expect(v.amountCents).toBe(1_200_000);
    expect(v.currency).toBe("VES");
    expect(v.method?.name).toBe("Pago Móvil");
    expect(v.description).toBe("mercado");
  });

  it("1.234,56 ves t=305,5 luz #luz @transf d=ayer // factura nov", () => {
    const v = okValue("1.234,56 ves t=305,5 luz #luz @transf d=ayer // factura nov");
    expect(v).toMatchObject({
      amountCents: 123_456,
      currency: "VES",
      rateMilli: 305_500,
      spentOn: "2026-12-01",
      description: "luz",
      note: "factura nov",
    });
    expect(v.category?.name).toBe("Servicios (luz, agua, internet)");
    expect(v.method?.name).toBe("Transferencia VES");
  });

  it("$25 uber #taxi @zelle !pendiente", () => {
    const v = okValue("$25 uber #taxi @zelle !pendiente");
    expect(v).toMatchObject({ amountCents: 2500, currency: "USD", status: "Pendiente" });
    expect(v.category?.name).toBe("Transporte / Vehículo");
  });

  it.each([
    ["25$ cafe #comida @cash", 2500, "USD"],
    ["25usd cafe #comida @cash", 2500, "USD"],
    ["12000bs cafe #comida @pm", 1_200_000, "VES"],
    ["12000 Bs. cafe #comida @pm", 1_200_000, "VES"],
    ["$ 10 cafe #comida @cash", 1000, "USD"],
    ["10 dólares cafe #comida @cash", 1000, "USD"],
    ["10 bolívares cafe #comida @pm", 1000, "VES"],
    ["25,5 bss cafe #comida @pm", 2550, "VES"],
  ])("%s", (text, cents, currency) => {
    const v = okValue(text);
    expect(v.amountCents).toBe(cents);
    expect(v.currency).toBe(currency);
  });

  it("tokens in any order and multi-word description", () => {
    const v = okValue("40 usd #salud cita con el doctor @zelle d=15/11 !parcial");
    expect(v).toMatchObject({
      description: "cita con el doctor",
      spentOn: "2026-11-15",
      status: "Parcial",
    });
  });

  it("@efectivo resolves by currency", () => {
    expect(okValue("5 usd pan #comida @efectivo").method?.name).toBe("Efectivo USD");
    expect(okValue("500 bs pan #comida @efectivo").method?.name).toBe("Efectivo VES");
  });

  it("accepts accents, case and unique prefixes in catalogs", () => {
    const v = okValue("5 usd libro #EDUCACIÓN @Zel");
    expect(v.category?.name).toBe("Educación");
    expect(v.method?.name).toBe("Zelle");
  });

  it("empty note becomes null; d=YYYY-MM-DD works", () => {
    const v = okValue("5 usd pan #comida @cash d=2026-11-30 //");
    expect(v.note).toBeNull();
    expect(v.spentOn).toBe("2026-11-30");
  });

  it("allows missing # and @ when not required (phase 3 drafts)", () => {
    const v = okValue("5 usd pan", false);
    expect(v.category).toBeNull();
    expect(v.method).toBeNull();
  });
});

describe("parseExpense — lenient catalogs (phase 3)", () => {
  it("keeps going with unknown or ambiguous # and @", () => {
    const v = okValue("5 usd pan #comdia @t", false);
    expect(v.category).toBeNull();
    expect(v.categoryIssue).toMatchObject({ kind: "unknown", input: "comdia" });
    expect(v.methodIssue).toMatchObject({ kind: "ambiguous" });
  });
});

describe("parseExpense — errors", () => {
  it.each([
    ["almuerzo #comida @cash", "missing_amount"],
    ["", "missing_amount"],
    ["0 usd almuerzo #comida @cash", "amount"],
    ["-25 usd almuerzo #comida @cash", "amount"],
    ["25,555 usd almuerzo #comida @cash", "amount"],
    ["25eur almuerzo #comida @cash", "unknown_currency"],
    ["$25bs almuerzo #comida @cash", "unknown_currency"],
    ["25 eur almuerzo #comida @cash", "missing_currency"],
    ["25 usd #comida @cash", "missing_description"],
    ["25 usd almuerzo #xyz @cash", "category"],
    ["25 usd almuerzo #comida #salud @cash", "duplicate"],
    ["25 usd almuerzo #comida @cash @pm", "duplicate"],
    ["25 usd almuerzo #comida @cash !pagado !anulado", "duplicate"],
    ["25 usd almuerzo #comida @cash d=hoy d=ayer", "duplicate"],
    ["25 usd almuerzo #comida @cash t=1 t=2", "duplicate"],
    ["25 usd almuerzo #comida @cash d=31/02", "invalid_date"],
    ["25 usd almuerzo #comida @cash t=0", "rate"],
    ["25 usd almuerzo # @cash", "empty_token"],
    ["25 usd almuerzo #comida @", "empty_token"],
    ["25 usd almuerzo #comida @cash !", "empty_token"],
    ["25 usd almuerzo #comida @cash t=", "empty_token"],
    ["25 usd almuerzo #comida @cash d=", "empty_token"],
    ["25 usd almuerzo #comida @bitcoin", "method"],
    ["25 usd almuerzo #comida @cash !pa", "status"],
    ["25 usd almuerzo @cash", "missing_category"],
    ["25 usd almuerzo #comida", "missing_method"],
  ])("%s → %s", (text, kind) => {
    expect(errKind(text)).toBe(kind);
  });

  it("rejects too-long descriptions", () => {
    expect(errKind(`5 usd ${"a".repeat(201)} #comida @cash`)).toBe("description_too_long");
  });
});

describe("looksLikeExpense", () => {
  it.each([
    ["25 usd almuerzo", true],
    ["$25 uber", true],
    ["12.000bs", true],
    ["hola", false],
    ["/g 25", false],
  ])("%s → %s", (text, expected) => {
    expect(looksLikeExpense(text)).toBe(expected);
  });
});

describe("parseExpense — words without # and @", () => {
  const summary = (text: string, require = true) => {
    const v = okValue(text, require);
    return { category: v.category?.name ?? null, method: v.method?.name ?? null, d: v.description };
  };

  it("detects category and method words anywhere and keeps the rest as description", () => {
    expect(summary("42.50 usd fibex internet pm")).toEqual({
      category: "Servicios (luz, agua, internet)",
      method: "Pago Móvil",
      d: "fibex",
    });
    expect(summary("25 usd comida efectivo almuerzo")).toEqual({
      category: "Alimentación",
      method: "Efectivo USD",
      d: "almuerzo",
    });
    expect(summary("12.000 bs zelle mercado del mes")).toMatchObject({
      category: "Alimentación",
      method: "Zelle",
      d: "del mes",
    });
  });

  it("ignores case, accents and trailing punctuation", () => {
    expect(summary("10 usd Farmacia, Débito ibuprofeno")).toEqual({
      category: "Salud",
      method: "Tarjeta de débito",
      d: "ibuprofeno",
    });
  });

  it("matches multi-word names (pago movil, efectivo bs, full names)", () => {
    expect(summary("5 usd taxi pago movil carrera")).toMatchObject({
      method: "Pago Móvil",
      category: "Transporte / Vehículo",
      d: "carrera",
    });
    expect(summary("300 bs pan efectivo bs comida")).toMatchObject({ method: "Efectivo VES" });
    expect(summary("20 usd regalo tarjeta de credito ropa")).toMatchObject({
      method: "Tarjeta de crédito",
      category: "Ropa y cuidado personal",
      d: "regalo",
    });
  });

  it("efectivo follows the currency", () => {
    expect(summary("300 bs pan comida efectivo").method).toBe("Efectivo VES");
    expect(summary("3 usd pan comida efectivo").method).toBe("Efectivo USD");
  });

  it("the last matching word wins; earlier ones stay in the description", () => {
    expect(summary("30 usd comida para el viaje mercado pm")).toEqual({
      category: "Alimentación",
      method: "Pago Móvil",
      d: "comida para el viaje",
    });
  });

  it("does not use prefixes: only whole words", () => {
    expect(summary("10 usd lucecitas pm", false)).toMatchObject({ category: null, d: "lucecitas" });
  });

  it("keeps the word as description when it is the only word", () => {
    expect(summary("50 usd mercado pm")).toEqual({
      category: "Alimentación",
      method: "Pago Móvil",
      d: "mercado",
    });
  });

  it("explicit # and @ still work and win over detection", () => {
    expect(summary("25 usd almuerzo comida #salud @zelle")).toEqual({
      category: "Salud",
      method: "Zelle",
      d: "almuerzo comida",
    });
  });

  it("missing pieces are left for the buttons (lenient) or reported (strict)", () => {
    expect(summary("25 usd almuerzo comida", false)).toEqual({
      category: "Alimentación",
      method: null,
      d: "almuerzo",
    });
    expect(errKind("25 usd almuerzo comida")).toBe("missing_method");
  });

  it("uses the user's catalog: custom items are detected, hidden ones are not", () => {
    const catalog = buildCatalog([{ id: 1, kind: "method", name: "Zelle Personal" }], ["c10"]);
    const r = parseExpense("80 usd hotel viajes zelle personal", now, today, {
      requireCategoryAndMethod: false,
      catalog,
    });
    expect(r).toMatchObject({
      ok: true,
      value: { method: { name: "Zelle Personal" }, category: null, description: "hotel viajes" },
    });
  });
});

describe("parseAmountInput", () => {
  it("reads an amount with or without a currency", () => {
    expect(parseAmountInput("25")).toEqual({
      ok: true,
      value: { amountCents: 2500, currency: null, rest: "" },
    });
    expect(parseAmountInput(" 12.000 bs ")).toEqual({
      ok: true,
      value: { amountCents: 1_200_000, currency: "VES", rest: "" },
    });
    expect(parseAmountInput("$25,5")).toMatchObject({
      ok: true,
      value: { amountCents: 2550, currency: "USD" },
    });
    expect(parseAmountInput("25usd")).toMatchObject({ value: { currency: "USD" } });
  });

  it("returns the words after the amount (a whole expense typed at once)", () => {
    expect(parseAmountInput("25 usd almuerzo comida pm")).toEqual({
      ok: true,
      value: { amountCents: 2500, currency: "USD", rest: "almuerzo comida pm" },
    });
    expect(parseAmountInput("25 almuerzo")).toEqual({
      ok: true,
      value: { amountCents: 2500, currency: null, rest: "almuerzo" },
    });
  });

  it("reports invalid amounts", () => {
    expect(parseAmountInput("hola")).toEqual({ ok: false, error: { kind: "missing_amount" } });
    expect(parseAmountInput("0")).toMatchObject({ ok: false, error: { kind: "amount" } });
    expect(parseAmountInput("25 eur")).toMatchObject({ value: { currency: null, rest: "eur" } });
    expect(parseAmountInput("25xyz")).toEqual({
      ok: false,
      error: { kind: "unknown_currency", input: "xyz" },
    });
  });
});

describe("formatAmountInput", () => {
  it("writes cents back in a form parseExpense reads", () => {
    expect(formatAmountInput(2500)).toBe("25.00");
    expect(formatAmountInput(1_200_005)).toBe("12000.05");
    expect(parseAmountInput(formatAmountInput(1_200_005))).toMatchObject({
      value: { amountCents: 1_200_005 },
    });
  });
});
