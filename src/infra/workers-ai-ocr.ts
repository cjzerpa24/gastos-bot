import { OcrUnavailableError, type ReceiptOcr } from "../app/receipts/scan-receipt";
import { classifyOcrError } from "../domain/ocr-error";

/**
 * Receipt OCR with Workers AI (binding `AI`): a vision model transcribes the photo and the
 * domain parser (src/domain/receipt.ts) extracts the fields, so the result stays testable.
 */
export const DEFAULT_OCR_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";

const SYSTEM =
  "Eres un OCR. Transcribe el texto de la imagen exactamente como aparece, línea por línea y en el mismo orden. " +
  "No traduzcas, no corrijas, no resumas y no agregues comentarios. Conserva números, puntos y comas tal cual.";

export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/** Calls Workers AI; quota and permission failures become `OcrUnavailableError`. */
async function runModel(ai: Ai, model: string, input: unknown): Promise<{ response?: unknown }> {
  try {
    // The model comes from config, so the binding's per-model typing cannot apply.
    const run = ai.run.bind(ai) as unknown as (m: string, i: unknown) => Promise<unknown>;
    return ((await run(model, input)) ?? {});
  } catch (e) {
    const kind = classifyOcrError(e instanceof Error ? e.message : String(e));
    if (kind !== "other") throw new OcrUnavailableError(kind);
    throw e;
  }
}

export function workersAiOcr(ai: Ai, model: string = DEFAULT_OCR_MODEL): ReceiptOcr {
  return {
    async transcribe(image, mimeType) {
      const out = await runModel(ai, model, {
        messages: [
          { role: "system", content: SYSTEM },
          {
            role: "user",
            content: [
              { type: "text", text: "Transcribe todo el texto de esta factura fiscal." },
              {
                type: "image_url",
                image_url: { url: `data:${mimeType};base64,${toBase64(image)}` },
              },
            ],
          },
        ],
        max_tokens: 1500,
        temperature: 0,
      });
      return typeof out.response === "string" ? out.response : "";
    },
  };
}

export const ocrFromEnv = (env: { AI?: Ai; OCR_MODEL?: string }): ReceiptOcr | null =>
  env.AI ? workersAiOcr(env.AI, env.OCR_MODEL?.trim() || DEFAULT_OCR_MODEL) : null;
