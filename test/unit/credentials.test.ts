import { describe, expect, it } from "vitest";
import {
  maskIdentifier,
  normalizeEmail,
  normalizePhone,
  parseIdentifier,
  userIdentifiers,
  validatePassword,
  validatePasswordFor,
} from "../../src/domain/credentials";

describe("normalizeEmail", () => {
  it.each([
    ["  Carlos@Gmail.com ", "carlos@gmail.com"],
    ["a.b+tag@sub.example.co", "a.b+tag@sub.example.co"],
  ])("accepts %s", (raw, expected) => {
    expect(normalizeEmail(raw)).toEqual({ ok: true, value: expected });
  });

  it.each(["no-at", "a@b", "a@@b.com", "a..b@x.com", "@x.com", "a@x.c"])("rejects %s", (raw) => {
    expect(normalizeEmail(raw).ok).toBe(false);
  });
});

describe("normalizePhone", () => {
  it.each([
    ["+584121234567", "+584121234567"],
    ["04121234567", "+584121234567"],
    ["0412-123 45 67", "+584121234567"],
    ["(0212) 1234567", "+582121234567"],
    ["+1 415 555 0100", "+14155550100"],
  ])("accepts %s", (raw, expected) => {
    expect(normalizePhone(raw)).toEqual({ ok: true, value: expected });
  });

  it("accepts Telegram contact numbers without + when told so", () => {
    expect(normalizePhone("584121234567", { assumeInternational: true })).toEqual({
      ok: true,
      value: "+584121234567",
    });
    expect(normalizePhone("584121234567").ok).toBe(false);
  });

  it.each(["4121234567", "+0412", "abc", "+58412", "0412123456"])("rejects %s", (raw) => {
    expect(normalizePhone(raw).ok).toBe(false);
  });
});

describe("parseIdentifier", () => {
  it("detects email and phone", () => {
    expect(parseIdentifier("X@Y.com")).toEqual({
      ok: true,
      value: { kind: "email", value: "x@y.com" },
    });
    expect(parseIdentifier("04141234567")).toEqual({
      ok: true,
      value: { kind: "phone", value: "+584141234567" },
    });
  });

  it("returns the specific error", () => {
    expect(parseIdentifier("x@y")).toEqual({ ok: false, error: "invalid_email" });
    expect(parseIdentifier("123")).toEqual({ ok: false, error: "invalid_phone" });
  });
});

describe("validatePassword", () => {
  const email = { kind: "email", value: "carlos.z@gmail.com" } as const;
  const phone = { kind: "phone", value: "+584121234567" } as const;

  it("accepts a valid password", () => {
    expect(validatePassword("Gastos2026", email)).toEqual({ ok: true, value: "Gastos2026" });
  });

  it.each([
    ["abc123", "length"],
    ["a1".repeat(33), "length"],
    ["Gastos 2026", "charset"],
    ["Gastos-2026", "charset"],
    ["contraseña1", "charset"],
    ["12345678", "needs_letter"],
    ["abcdefgh", "needs_digit"],
  ])("rejects %s with %s", (pw, error) => {
    expect(validatePassword(pw)).toEqual({ ok: false, error });
  });

  it("rejects passwords containing the identifier", () => {
    expect(validatePassword("carlosz99", email)).toEqual({
      ok: false,
      error: "contains_identifier",
    });
    expect(validatePassword("CarlosZgmailcom1", email).ok).toBe(false);
    expect(validatePassword("x04121234567", phone).ok).toBe(false);
    expect(validatePassword("a584121234567", phone).ok).toBe(false);
    expect(validatePassword("q4121234567", phone).ok).toBe(false);
  });

  it("ignores very short email local parts", () => {
    expect(validatePassword("abc12345", { kind: "email", value: "ab@x.com" }).ok).toBe(true);
  });
});

describe("maskIdentifier", () => {
  it("masks email and phone", () => {
    expect(maskIdentifier({ kind: "email", value: "carlos@gmail.com" })).toBe("c***@gmail.com");
    expect(maskIdentifier({ kind: "phone", value: "+584121234567" })).toBe("+58412***4567");
    expect(maskIdentifier({ kind: "phone", value: "+1234567" })).toBe("+12***");
  });
});

describe("userIdentifiers / validatePasswordFor", () => {
  const user = { email: "carlos@example.com", phone: "+584121234567" };

  it("lists the account identifiers, email first", () => {
    expect(userIdentifiers(user)).toEqual([
      { kind: "email", value: "carlos@example.com" },
      { kind: "phone", value: "+584121234567" },
    ]);
    expect(userIdentifiers({ email: null, phone: null })).toEqual([]);
  });

  it("checks the password against every identifier", () => {
    const ids = userIdentifiers(user);
    expect(validatePasswordFor("Ahorro2025xy", ids)).toEqual({ ok: true, value: "Ahorro2025xy" });
    expect(validatePasswordFor("carlos2025", ids)).toEqual({
      ok: false,
      error: "contains_identifier",
    });
    expect(validatePasswordFor("x04121234567", ids)).toEqual({
      ok: false,
      error: "contains_identifier",
    });
    expect(validatePasswordFor("corta1", [])).toEqual({ ok: false, error: "length" });
  });
});
