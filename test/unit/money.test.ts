import { describe, expect, it } from "vitest";
import {
  centsToDecimal,
  formatMoney,
  formatRate,
  formatUsd,
  formatVes,
  milliToDecimal,
  usdFromVes,
  vesFromUsd,
} from "../../src/domain/money";

describe("conversions", () => {
  it("converts VES to USD and back with rounding", () => {
    expect(usdFromVes(1_200_000, 305_000)).toBe(3934); // Bs. 12.000,00 / 305 = $39.34
    expect(vesFromUsd(2500, 305_500)).toBe(763_750);
    expect(usdFromVes(1, 305_000)).toBe(0);
    expect(vesFromUsd(1, 305_500)).toBe(306); // 305.5 rounds half up
  });
});

describe("formatting", () => {
  it.each([
    [0, "$0.00"],
    [5, "$0.05"],
    [123456, "$1,234.56"],
    [100000000, "$1,000,000.00"],
    [-2500, "-$25.00"],
  ])("formatUsd(%i) = %s", (c, s) => {
    expect(formatUsd(c)).toBe(s);
  });

  it.each([
    [123456, "Bs. 1.234,56"],
    [37654000, "Bs. 376.540,00"],
    [99, "Bs. 0,99"],
  ])("formatVes(%i) = %s", (c, s) => {
    expect(formatVes(c)).toBe(s);
  });

  it("formats by currency, rates and CSV decimals", () => {
    expect(formatMoney(100, "USD")).toBe("$1.00");
    expect(formatMoney(100, "VES")).toBe("Bs. 1,00");
    expect(formatRate(305_000)).toBe("305,00");
    expect(formatRate(305_500)).toBe("305,50");
    expect(formatRate(305_125)).toBe("305,125");
    expect(formatRate(1_305_000)).toBe("1.305,00");
    expect(centsToDecimal(123456)).toBe("1234.56");
    expect(centsToDecimal(-5)).toBe("-0.05");
    expect(milliToDecimal(305_500)).toBe("305.500");
  });
});
