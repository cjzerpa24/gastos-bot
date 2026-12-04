import { describe, expect, it } from "vitest";
import {
  isoWeekday,
  nextOccurrence,
  occurrencesBetween,
  perMonthFactor,
  ruleError,
  type RecurrenceRule,
} from "../../src/domain/recurrence";

const rule = (o: Partial<RecurrenceRule>): RecurrenceRule => ({
  frequency: "monthly",
  dayOfMonth: 5,
  secondDayOfMonth: null,
  weekday: null,
  monthOfYear: null,
  startDate: "2026-01-01",
  endDate: null,
  paused: false,
  ...o,
});

describe("monthly", () => {
  it("day 31 falls on the last day of shorter months", () => {
    expect(occurrencesBetween(rule({ dayOfMonth: 31 }), "2026-01-01", "2026-06-30")).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
      "2026-05-31",
      "2026-06-30",
    ]);
  });
  it("days 29 and 30 in February, leap and not leap", () => {
    expect(occurrencesBetween(rule({ dayOfMonth: 29 }), "2028-02-01", "2028-03-31")).toEqual([
      "2028-02-29",
      "2028-03-29",
    ]);
    expect(occurrencesBetween(rule({ dayOfMonth: 30 }), "2027-02-01", "2027-03-31")).toEqual([
      "2027-02-28",
      "2027-03-30",
    ]);
    expect(occurrencesBetween(rule({ dayOfMonth: 30 }), "2028-02-01", "2028-02-29")).toEqual([
      "2028-02-29",
    ]);
  });
  it("day 0 is the last day", () => {
    expect(occurrencesBetween(rule({ dayOfMonth: 0 }), "2026-02-01", "2026-03-31")).toEqual([
      "2026-02-28",
      "2026-03-31",
    ]);
  });
});

describe("semimonthly", () => {
  it("15 and last", () => {
    const r = rule({ frequency: "semimonthly", dayOfMonth: 15, secondDayOfMonth: 0 });
    expect(occurrencesBetween(r, "2028-02-01", "2028-04-30")).toEqual([
      "2028-02-15",
      "2028-02-29",
      "2028-03-15",
      "2028-03-31",
      "2028-04-15",
      "2028-04-30",
    ]);
  });
  it("30 and last collapse into one date in February", () => {
    const r = rule({ frequency: "semimonthly", dayOfMonth: 30, secondDayOfMonth: 0 });
    expect(occurrencesBetween(r, "2026-02-01", "2026-02-28")).toEqual(["2026-02-28"]);
  });
});

describe("weekly and yearly", () => {
  it("weekly on Mondays", () => {
    expect(isoWeekday("2026-12-07")).toBe(1);
    expect(isoWeekday("2026-12-06")).toBe(7);
    const r = rule({ frequency: "weekly", dayOfMonth: null, weekday: 1 });
    expect(occurrencesBetween(r, "2026-12-01", "2026-12-31")).toEqual([
      "2026-12-07",
      "2026-12-14",
      "2026-12-21",
      "2026-12-28",
    ]);
  });
  it("yearly on 29/02 falls on 28/02 in non-leap years", () => {
    const r = rule({ frequency: "yearly", dayOfMonth: 29, monthOfYear: 2 });
    expect(occurrencesBetween(r, "2026-01-01", "2029-12-31")).toEqual([
      "2026-02-28",
      "2027-02-28",
      "2028-02-29",
      "2029-02-28",
    ]);
    expect(nextOccurrence(r, "2028-02-29")).toBe("2029-02-28");
  });
});

describe("validity window", () => {
  it("respects start_date and end_date", () => {
    const r = rule({ startDate: "2026-03-10", endDate: "2026-05-05" });
    expect(occurrencesBetween(r, "2026-01-01", "2026-12-31")).toEqual(["2026-04-05", "2026-05-05"]);
    expect(nextOccurrence(r, "2026-05-05")).toBeNull();
  });
  it("paused rules have no dates", () => {
    const r = rule({ paused: true });
    expect(occurrencesBetween(r, "2026-01-01", "2026-12-31")).toEqual([]);
    expect(nextOccurrence(r, "2026-01-01")).toBeNull();
  });
  it("a 31-day catch-up window gets every missed date once", () => {
    const r = rule({ frequency: "semimonthly", dayOfMonth: 15, secondDayOfMonth: 0 });
    expect(occurrencesBetween(r, "2026-11-04", "2026-12-04")).toEqual(["2026-11-15", "2026-11-30"]);
  });
  it("nextOccurrence is strictly after", () => {
    expect(nextOccurrence(rule({}), "2026-12-05")).toBe("2027-01-05");
    expect(nextOccurrence(rule({}), "2026-12-04")).toBe("2026-12-05");
  });
});

describe("ruleError", () => {
  it("validates the fields of each frequency", () => {
    expect(ruleError(rule({}))).toBeNull();
    expect(ruleError(rule({ dayOfMonth: 32 }))).toBe("day");
    expect(ruleError(rule({ dayOfMonth: null }))).toBe("day");
    expect(
      ruleError(rule({ frequency: "semimonthly", dayOfMonth: 15, secondDayOfMonth: 15 })),
    ).toBe("day");
    expect(
      ruleError(rule({ frequency: "semimonthly", dayOfMonth: 15, secondDayOfMonth: 0 })),
    ).toBeNull();
    expect(ruleError(rule({ frequency: "weekly", weekday: 8 }))).toBe("weekday");
    expect(ruleError(rule({ frequency: "weekly", weekday: 3 }))).toBeNull();
    expect(ruleError(rule({ frequency: "yearly", dayOfMonth: 31, monthOfYear: 4 }))).toBe("day");
    expect(ruleError(rule({ frequency: "yearly", dayOfMonth: 29, monthOfYear: 2 }))).toBeNull();
    expect(ruleError(rule({ frequency: "yearly", dayOfMonth: 1, monthOfYear: 13 }))).toBe("month");
    expect(ruleError(rule({ frequency: "yearly", dayOfMonth: 0, monthOfYear: 1 }))).toBe("day");
    expect(ruleError(rule({ endDate: "2025-12-31" }))).toBe("end_date");
  });
  it("monthly factor", () => {
    expect(perMonthFactor("semimonthly")).toBe(2);
    expect(perMonthFactor("yearly")).toBeCloseTo(1 / 12);
  });
});
