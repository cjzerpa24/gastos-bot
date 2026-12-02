import { describe, expect, it } from "vitest";
import { parseAmount, parseRate } from "../../src/domain/parse-amount";

describe("parseAmount", () => {
  it.each([
    ["25", 2500],
    ["25,5", 2550],
    ["25.50", 2550],
    ["25.5", 2550],
    ["12.000", 1_200_000],
    ["1.234.567", 123_456_700],
    ["1.234,56", 123_456],
    ["1,234.56", 123_456],
    ["1.234.567,89", 123_456_789],
    ["0,01", 1],
    [",5", 50],
    ["+25", 2500],
    ["100", 10000],
  ])("%s → %i cents", (raw, cents) => {
    expect(parseAmount(raw)).toEqual({ ok: true, value: cents });
  });

  it.each([
    ["0", "zero"],
    ["0,00", "zero"],
    ["-25", "negative"],
    ["25,555", "too_many_decimals"],
    ["1,234", "too_many_decimals"],
    ["25.555.5", "invalid"],
    ["1,2,3", "invalid"],
    ["1.23.456", "invalid"],
    ["12,34.567,8", "invalid"],
    ["1,2345.67", "invalid"],
    ["abc", "invalid"],
    ["25,", "invalid"],
    ["", "invalid"],
    [".", "invalid"],
    ["1234567890123", "invalid"],
  ])("%s → %s", (raw, error) => {
    expect(parseAmount(raw)).toEqual({ ok: false, error });
  });
});

describe("parseRate", () => {
  it("allows three decimals", () => {
    expect(parseRate("305,5")).toEqual({ ok: true, value: 305_500 });
    expect(parseRate("305,125")).toEqual({ ok: true, value: 305_125 });
    expect(parseRate("305.50")).toEqual({ ok: true, value: 305_500 });
    expect(parseRate("0")).toEqual({ ok: false, error: "zero" });
    expect(parseRate("1,2345")).toEqual({ ok: false, error: "too_many_decimals" });
  });
});
