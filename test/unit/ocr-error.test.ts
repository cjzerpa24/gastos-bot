import { describe, expect, it } from "vitest";
import { classifyOcrError } from "../../src/domain/ocr-error";

describe("classifyOcrError", () => {
  it("recognizes the daily quota", () => {
    expect(classifyOcrError("AiError: 3036: Account limited")).toBe("quota");
    expect(classifyOcrError("You have used up your daily free allocation of 10,000 neurons")).toBe(
      "quota",
    );
  });
  it("recognizes a restricted model", () => {
    expect(classifyOcrError("AiError: 5035: model restricted")).toBe("restricted");
    expect(classifyOcrError("HTTP 403 Forbidden")).toBe("restricted");
    expect(classifyOcrError("5016: you must agree to the license")).toBe("restricted");
  });
  it("anything else is other", () => {
    expect(classifyOcrError("InferenceUpstreamError: timeout")).toBe("other");
    expect(classifyOcrError("")).toBe("other");
  });
});
