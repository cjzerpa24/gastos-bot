import { describe, expect, it } from "vitest";
import {
  recurringMonth,
  type RecurringMonthInput,
  type TemplateLike,
} from "../../src/domain/recurring-summary";

const template = (over: Partial<TemplateLike>): TemplateLike => ({
  id: 1,
  currency: "USD",
  amountCents: 2000,
  frequency: "monthly",
  dayOfMonth: 5,
  secondDayOfMonth: null,
  weekday: null,
  monthOfYear: null,
  startDate: "2026-01-01",
  endDate: null,
  paused: false,
  ...over,
});

const base: RecurringMonthInput = {
  range: { start: "2026-12-01", end: "2026-12-31" },
  today: "2026-12-15",
  templates: [],
  occurrences: [],
  expenses: [],
  lastPaid: new Map(),
  rateMilli: null,
};

describe("recurringMonth", () => {
  it("is null without recurring expenses in the month", () => {
    expect(recurringMonth(base)).toBeNull();
  });

  it("counts paid (real amount), pending, skipped and the dates still ahead", () => {
    const r = recurringMonth({
      ...base,
      templates: [
        template({ id: 1, dayOfMonth: 5 }), // paid
        template({ id: 2, dayOfMonth: 10, amountCents: 5000 }), // pending, overdue
        template({ id: 3, dayOfMonth: 12 }), // skipped
        template({ id: 4, dayOfMonth: 20, amountCents: 3000 }), // ahead, not generated
        template({ id: 5, dayOfMonth: 25, paused: true }), // paused: nothing
        template({ id: 6, frequency: "weekly", dayOfMonth: null, weekday: 1, amountCents: 100 }),
      ],
      occurrences: [
        {
          recurringId: 1,
          dueDate: "2026-12-05",
          status: "paid",
          expenseId: 9,
          amountCents: 2000,
          currency: "USD",
        },
        {
          recurringId: 2,
          dueDate: "2026-12-10",
          status: "pending",
          expenseId: null,
          amountCents: 5000,
          currency: "USD",
        },
        {
          recurringId: 3,
          dueDate: "2026-12-12",
          status: "skipped",
          expenseId: null,
          amountCents: 2000,
          currency: "USD",
        },
        {
          recurringId: 6,
          dueDate: "2026-12-07",
          status: "paid",
          expenseId: 10,
          amountCents: 100,
          currency: "USD",
        },
        {
          recurringId: 6,
          dueDate: "2026-12-14",
          status: "pending",
          expenseId: null,
          amountCents: 100,
          currency: "USD",
        },
      ],
      expenses: [
        { id: 9, status: "Pagado", amountUsdCents: 2150 },
        { id: 10, status: "Anulado", amountUsdCents: 100 },
      ],
    });
    // Weekly: 07 paid (voided: 0), 14 pending, 21 and 28 ahead.
    expect(r).toEqual({
      count: 8,
      paid: 2,
      pending: 5,
      skipped: 1,
      totalUsdCents: 2150 + 5000 + 3000 + 300,
      toPayUsdCents: 5000 + 3000 + 300,
      approx: false,
    });
  });

  it("a generated future occurrence is not counted twice", () => {
    const r = recurringMonth({
      ...base,
      templates: [template({ id: 1, dayOfMonth: 16 })],
      occurrences: [
        {
          recurringId: 1,
          dueDate: "2026-12-16",
          status: "pending",
          expenseId: null,
          amountCents: 2000,
          currency: "USD",
        },
      ],
    });
    expect(r).toMatchObject({ count: 1, pending: 1, toPayUsdCents: 2000 });
  });

  it("estimates variable and Bs. amounts, marked approx", () => {
    const r = recurringMonth({
      ...base,
      templates: [
        template({ id: 1, dayOfMonth: 20, amountCents: null, currency: "VES" }),
        template({ id: 2, dayOfMonth: 21, amountCents: null }),
      ],
      lastPaid: new Map([[1, 600_000]]),
      rateMilli: 300_000,
    });
    // Bs. 6.000,00 at 300 = $20.00; template 2 has never been paid: $0 but counted.
    expect(r).toEqual({
      count: 2,
      paid: 0,
      pending: 2,
      skipped: 0,
      totalUsdCents: 2000,
      toPayUsdCents: 2000,
      approx: true,
    });
    expect(
      recurringMonth({ ...base, templates: [template({ dayOfMonth: 20, currency: "VES" })] }),
    ).toMatchObject({ toPayUsdCents: 0, approx: true });
  });

  it("a past month only has what was stored; a paid one from another month uses the template", () => {
    const r = recurringMonth({
      ...base,
      range: { start: "2026-11-01", end: "2026-11-30" },
      templates: [template({ id: 1 })],
      occurrences: [
        {
          recurringId: 1,
          dueDate: "2026-11-05",
          status: "paid",
          expenseId: 77,
          amountCents: 2000,
          currency: "USD",
        },
      ],
    });
    expect(r).toMatchObject({ count: 1, paid: 1, totalUsdCents: 2000, toPayUsdCents: 0 });
  });
});
