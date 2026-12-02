import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  currentMonth,
  formatDate,
  formatDayMonth,
  monthLabel,
  monthName,
  monthRange,
  parseDate,
  parseMonthArg,
  todayCaracas,
  yesterdayCaracas,
} from "../../src/domain/dates";

// 2026-12-02 15:00 UTC = 11:00 in Caracas
const now = new Date("2026-12-02T15:00:00Z");

describe("today in Caracas", () => {
  it("uses UTC-4", () => {
    expect(todayCaracas(now)).toBe("2026-12-02");
    expect(yesterdayCaracas(now)).toBe("2026-12-01");
  });

  it("23:30 in Caracas is already the next day in UTC but still today in Caracas", () => {
    const late = new Date("2026-12-03T03:30:00Z"); // 02/12 23:30 Caracas
    expect(todayCaracas(late)).toBe("2026-12-02");
    expect(todayCaracas(new Date("2026-12-03T04:00:00Z"))).toBe("2026-12-03");
  });

  it("adds days across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("parseDate", () => {
  it.each([
    ["hoy", "2026-12-02"],
    ["ayer", "2026-12-01"],
    ["HOY", "2026-12-02"],
    ["2026-11-15", "2026-11-15"],
    ["2026-2-5", "2026-02-05"],
    ["15/11", "2026-11-15"],
    ["1/12", "2026-12-01"],
    ["25/12", "2025-12-25"], // future in this year -> previous year
    ["15/11/2025", "2025-11-15"],
    ["15/11/25", "2025-11-15"],
    ["29/02/2024", "2024-02-29"],
  ])("%s → %s", (raw, expected) => {
    expect(parseDate(raw, now)).toEqual({ ok: true, value: expected });
  });

  it.each(["31/02", "2026-13-01", "30/02/2024", "mañana", "15-11-2026x", "1999-01-01", "32/01"])(
    "rejects %s",
    (raw) => {
      expect(parseDate(raw, now)).toEqual({ ok: false, error: "invalid_date" });
    },
  );
});

describe("formatting", () => {
  it("formats dd/mm/aaaa", () => {
    expect(formatDate("2026-12-02")).toBe("02/12/2026");
    expect(formatDayMonth("2026-12-02")).toBe("02/12");
  });
});

describe("months", () => {
  it("computes ranges and labels", () => {
    expect(currentMonth(now)).toBe("2026-12");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(monthRange("2026-11")).toEqual({ start: "2026-11-01", end: "2026-12-01" });
    expect(monthRange("2026-12")).toEqual({ start: "2026-12-01", end: "2027-01-01" });
    expect(monthLabel("2026-11")).toBe("noviembre 2026");
    expect(monthName("2026-10")).toBe("octubre");
  });

  it.each([
    ["", "2026-12"],
    ["anterior", "2026-11"],
    ["2026-07", "2026-07"],
    ["2025-1", "2025-01"],
    ["11", "2026-11"],
    ["12", "2026-12"],
    ["1", "2026-01"],
    ["noviembre", "2026-11"],
  ])("parseMonthArg(%s) = %s", (raw, expected) => {
    expect(parseMonthArg(raw, now)).toEqual({ ok: true, value: expected });
  });

  it("puts a month that has not started into the previous year", () => {
    const jan = new Date("2026-01-10T12:00:00Z");
    expect(parseMonthArg("12", jan)).toEqual({ ok: true, value: "2025-12" });
  });

  it.each(["13", "2026-13", "0", "foo"])("rejects %s", (raw) => {
    expect(parseMonthArg(raw, now)).toEqual({ ok: false, error: "invalid_month" });
  });
});
