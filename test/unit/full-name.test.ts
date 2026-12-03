import { describe, expect, it } from "vitest";
import { MAX_FULL_NAME, normalizeFullName } from "../../src/domain/full-name";

describe("normalizeFullName", () => {
  it("trims and collapses spaces, keeping accents, ñ, apostrophes, hyphens and dots", () => {
    expect(normalizeFullName("  Carlos   José  Zerpa ")).toEqual({
      ok: true,
      value: "Carlos José Zerpa",
    });
    expect(normalizeFullName("María Peña-O'Neill Jr.")).toEqual({
      ok: true,
      value: "María Peña-O'Neill Jr.",
    });
    expect(normalizeFullName("Ana\tLucía\nRíos")).toEqual({ ok: true, value: "Ana Lucía Ríos" });
  });

  it("normalizes to NFC, so a decomposed accent counts as one letter", () => {
    const r = normalizeFullName("José");
    expect(r).toEqual({ ok: true, value: "José" });
  });

  it("rejects names that are too short or too long", () => {
    expect(normalizeFullName("")).toEqual({ ok: false, error: "length" });
    expect(normalizeFullName("  A ")).toEqual({ ok: false, error: "length" });
    expect(normalizeFullName("A".repeat(MAX_FULL_NAME))).toMatchObject({ ok: true });
    expect(normalizeFullName("A".repeat(MAX_FULL_NAME + 1))).toEqual({
      ok: false,
      error: "length",
    });
  });

  it("rejects digits, symbols, emoji and names that do not start with a letter", () => {
    for (const bad of ["Carlos2", "<b>Ana</b>", "Ana 😀", "@ana", "-Ana", "Ana_Ríos", "'' --"]) {
      expect(normalizeFullName(bad), bad).toEqual({ ok: false, error: "charset" });
    }
  });
});
