import { describe, expect, it } from "vitest";
import { windowLimitedUntil } from "../../src/app/auth/rate-limit";

const at = (min: number) => new Date(Date.UTC(2026, 11, 4, 12, 0) + min * 60_000);
const HOUR = 60 * 60_000;

describe("windowLimitedUntil", () => {
  it("allows up to max-1 failures in the window", () => {
    expect(windowLimitedUntil([at(0), at(1)], at(2), 3, HOUR)).toBeNull();
  });

  it("locks when max failures fall inside the window, until the oldest leaves it", () => {
    const f = [at(0), at(10), at(20)];
    expect(windowLimitedUntil(f, at(30), 3, HOUR)).toEqual(at(60));
    expect(windowLimitedUntil(f, at(60), 3, HOUR)).toBeNull();
  });

  it("ignores failures older than the window", () => {
    expect(windowLimitedUntil([at(-90), at(10), at(20)], at(30), 3, HOUR)).toBeNull();
  });
});
