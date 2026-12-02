import { describe, expect, it } from "vitest";
import { redact, redactString } from "../../src/log";

describe("log redaction", () => {
  it("redacts secret-looking keys", () => {
    expect(redact({ password: "abc123", user_id: 7, nested: { token: "x" } })).toEqual({
      password: "[REDACTED]",
      user_id: 7,
      nested: { token: "[REDACTED]" },
    });
  });

  it("redacts bot tokens and long hex inside strings", () => {
    expect(redactString("bot 123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawq failed")).toBe(
      "bot [REDACTED] failed",
    );
    expect(redactString("s=" + "a".repeat(64))).toBe("s=[REDACTED]");
  });

  it("handles errors and arrays", () => {
    expect(redact([new Error("boom")])).toEqual([{ name: "Error", message: "boom" }]);
  });
});
