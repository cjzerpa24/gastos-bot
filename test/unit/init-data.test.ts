import { describe, expect, it } from "vitest";
import { makeInitData as mk } from "../miniapp-helpers";
import {
  dataCheckString,
  signInitData,
  toHex,
  validateInitData,
} from "../../src/miniapp/init-data";

const TOKEN = "123456:TEST-TOKEN";
const now = new Date("2026-12-02T15:00:00Z");
const nowSec = Math.floor(now.getTime() / 1000);

const makeInitData = (f: Record<string, string>, token = TOKEN) => mk(f, token);

const base = () => ({
  auth_date: String(nowSec - 60),
  query_id: "AAH",
  user: JSON.stringify({ id: 777, first_name: "Ana" }),
});

describe("initData", () => {
  it("builds the data-check-string sorted and without hash", () => {
    const p = new URLSearchParams("user=x&hash=abc&auth_date=1&a=2");
    expect(dataCheckString(p)).toBe("a=2\nauth_date=1\nuser=x");
  });

  it("matches an independently computed HMAC vector", async () => {
    // secret = HMAC_SHA256("WebAppData", token); hash = HMAC_SHA256(secret, dcs)
    const enc = new TextEncoder();
    const k1 = await crypto.subtle.importKey(
      "raw",
      enc.encode("WebAppData"),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const secret = new Uint8Array(await crypto.subtle.sign("HMAC", k1, enc.encode(TOKEN)));
    const k2 = await crypto.subtle.importKey(
      "raw",
      secret,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const expected = toHex(
      new Uint8Array(await crypto.subtle.sign("HMAC", k2, enc.encode("auth_date=1\nuser=x"))),
    );
    expect(await signInitData(new URLSearchParams("user=x&auth_date=1"), TOKEN)).toBe(expected);
  });

  it("accepts valid data", async () => {
    const raw = await makeInitData(base());
    expect(await validateInitData(raw, TOKEN, now)).toEqual({
      ok: true,
      value: { telegramUserId: 777, authDate: nowSec - 60 },
    });
  });

  it("rejects tampering, another bot's token and missing data", async () => {
    const raw = await makeInitData(base());
    const tampered = raw.replace("777", "778");
    expect(await validateInitData(tampered, TOKEN, now)).toEqual({ ok: false, error: "bad_hash" });
    expect(await validateInitData(await makeInitData(base(), "999:OTHER"), TOKEN, now)).toEqual({
      ok: false,
      error: "bad_hash",
    });
    expect(await validateInitData("", TOKEN, now)).toEqual({ ok: false, error: "missing" });
    expect(await validateInitData("user=x", TOKEN, now)).toEqual({ ok: false, error: "bad_hash" });
  });

  it("rejects auth_date older than 24 h", async () => {
    const raw = await makeInitData({ ...base(), auth_date: String(nowSec - 24 * 3600 - 1) });
    expect(await validateInitData(raw, TOKEN, now)).toEqual({ ok: false, error: "expired" });
    const future = await makeInitData({ ...base(), auth_date: String(nowSec + 3600) });
    expect(await validateInitData(future, TOKEN, now)).toEqual({ ok: false, error: "expired" });
  });

  it("requires a user with a numeric id", async () => {
    const noUser = await makeInitData({ auth_date: String(nowSec) });
    expect(await validateInitData(noUser, TOKEN, now)).toEqual({ ok: false, error: "no_user" });
    const badJson = await makeInitData({ auth_date: String(nowSec), user: "{" });
    expect(await validateInitData(badJson, TOKEN, now)).toEqual({ ok: false, error: "no_user" });
  });
});
