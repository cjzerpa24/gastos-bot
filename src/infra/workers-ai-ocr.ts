import type { ReceiptOcr } from "../app/receipts/scan-receipt";

/**
 * Receipt OCR with Workers AI (binding `AI`): a vision model transcribes the photo and the
 * domain parser (src/domain/receipt.ts) extracts the fields, so the result stays testable.
 */
export const OCR_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";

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

export function workersAiOcr(ai: Ai): ReceiptOcr {
  return {
    async transcribe(image, mimeType) {
      const out = await ai.run(OCR_MODEL, {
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

export const ocrFromEnv = (env: { AI?: Ai }): ReceiptOcr | null =>
  env.AI ? workersAiOcr(env.AI) : null;
