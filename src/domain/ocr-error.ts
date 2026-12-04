/** Workers AI failures that need their own message (PLAN 8.6.2). */
export type OcrFailure = "quota" | "restricted" | "other";

/**
 * Classifies a Workers AI error message. Daily free allocation used up: code 3036 / "neurons".
 * Model not allowed for the account (e.g. licence not accepted): HTTP 403 / code 5035 / 5016.
 */
export function classifyOcrError(message: string): OcrFailure {
  if (/\b3036\b|daily free allocation|neurons|daily.*quota/i.test(message)) return "quota";
  if (/\b403\b|\b5035\b|\b5016\b|forbidden|not (?:allowed|permitted)|agree/i.test(message)) {
    return "restricted";
  }
  return "other";
}
