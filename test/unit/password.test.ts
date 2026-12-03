import { describe, expect, it } from "vitest";
import {
  fromBase64,
  hashPassword,
  timingSafeEqual,
  toBase64,
  verifyPassword,
} from "../../src/infra/crypto/password";

describe("password hashing", () => {
  it("produces 32-byte hash and 16-byte salt in base64", async () => {
    const h = await hashPassword("Gastos2026", 1000);
    expect(fromBase64(h.hash)).toHaveLength(32);
    expect(fromBase64(h.salt)).toHaveLength(16);
    expect(h.iterations).toBe(1000);
  });

  it("same input with different salts gives different hashes", async () => {
    const a = await hashPassword("Gastos2026", 1000);
    const b = await hashPassword("Gastos2026", 1000);
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
  });

  it("verifies the right password and rejects a wrong one", async () => {
    const h = await hashPassword("Gastos2026", 1000);
    expect(await verifyPassword("Gastos2026", h)).toBe(true);
    expect(await verifyPassword("Gastos2027", h)).toBe(false);
  });

  it("respects the stored iteration count", async () => {
    const h = await hashPassword("Gastos2026", 1500);
    expect(await verifyPassword("Gastos2026", h)).toBe(true);
    expect(await verifyPassword("Gastos2026", { ...h, iterations: 1000 })).toBe(false);
  });

  it("is deterministic for a fixed salt (RFC-style vector self-check)", async () => {
    const salt = new Uint8Array(16).fill(7);
    const a = await hashPassword("abc12345", 10, salt);
    const b = await hashPassword("abc12345", 10, salt);
    expect(a.hash).toBe(b.hash);
  });

  it("rejects iteration counts Workers cannot run", async () => {
    await expect(hashPassword("x", 100_001)).rejects.toThrow(RangeError);
    await expect(hashPassword("x", 0)).rejects.toThrow(RangeError);
  });
});

describe("helpers", () => {
  it("round-trips base64", () => {
    const bytes = new Uint8Array([0, 1, 254, 255]);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });

  it("compares in constant time", () => {
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 0]))).toBe(false);
  });
});
