import { describe, expect, it } from "vitest";
import { MAX_RECEIPT_BYTES, telegramFileDownloader } from "../../src/infra/telegram-file";
import { OcrUnavailableError } from "../../src/app/receipts/scan-receipt";
import {
  DEFAULT_OCR_MODEL,
  ocrFromEnv,
  toBase64,
  workersAiOcr,
} from "../../src/infra/workers-ai-ocr";

describe("workersAiOcr", () => {
  it("sends the image as a base64 data URL to the vision model and returns its text", async () => {
    const runs: { model: string; input: unknown }[] = [];
    const ai = {
      run: (model: string, input: unknown) => {
        runs.push({ model, input });
        return Promise.resolve({ response: "SENIAT\nTOTAL 1,00" });
      },
    } as unknown as Ai;
    const text = await workersAiOcr(ai).transcribe(new Uint8Array([1, 2, 3]), "image/png");
    expect(text).toBe("SENIAT\nTOTAL 1,00");
    expect(runs[0]?.model).toBe(DEFAULT_OCR_MODEL);
    const input = runs[0]?.input as {
      messages: { role: string; content: unknown }[];
      temperature: number;
    };
    expect(input.temperature).toBe(0);
    expect(input.messages[1]?.content).toEqual([
      expect.objectContaining({ type: "text" }),
      { type: "image_url", image_url: { url: "data:image/png;base64,AQID" } },
    ]);
  });

  it("returns empty text when the model answers something else", async () => {
    const ai = { run: () => Promise.resolve({ response: { x: 1 } }) } as unknown as Ai;
    expect(await workersAiOcr(ai).transcribe(new Uint8Array(), "image/jpeg")).toBe("");
  });

  it("base64-encodes large buffers in chunks", () => {
    const big = new Uint8Array(100_000).fill(65);
    expect(atob(toBase64(big))).toBe("A".repeat(100_000));
  });

  it("uses OCR_MODEL from env when set", async () => {
    const models: string[] = [];
    const ai = {
      run: (model: string) => {
        models.push(model);
        return Promise.resolve({ response: "ok" });
      },
    } as unknown as Ai;
    await ocrFromEnv({ AI: ai, OCR_MODEL: "@cf/test/other" })?.transcribe(
      new Uint8Array(),
      "image/png",
    );
    await ocrFromEnv({ AI: ai, OCR_MODEL: " " })?.transcribe(new Uint8Array(), "image/png");
    expect(models).toEqual(["@cf/test/other", DEFAULT_OCR_MODEL]);
  });

  it("turns quota and permission errors into OcrUnavailableError", async () => {
    const failing = (message: string) =>
      workersAiOcr({ run: () => Promise.reject(new Error(message)) } as unknown as Ai)
        .transcribe(new Uint8Array(), "image/png")
        .catch((e: unknown) => e);
    const quota = await failing(
      "3036: you have used up your daily free allocation of 10,000 neurons",
    );
    expect(quota).toBeInstanceOf(OcrUnavailableError);
    expect((quota as OcrUnavailableError).kind).toBe("quota");
    expect(((await failing("5035: Forbidden")) as OcrUnavailableError).kind).toBe("restricted");
    const other = await failing("network down");
    expect(other).not.toBeInstanceOf(OcrUnavailableError);
  });

  it("is off without the AI binding", () => {
    expect(ocrFromEnv({})).toBeNull();
    expect(ocrFromEnv({ AI: { run: () => Promise.resolve({}) } as unknown as Ai })).not.toBeNull();
  });
});

describe("telegramFileDownloader", () => {
  it("downloads from the file endpoint and never puts the token in errors", async () => {
    const urls: string[] = [];
    const ok = telegramFileDownloader("123:SECRET", (u) => {
      urls.push(u);
      return Promise.resolve(new Response(new Uint8Array([9, 8])));
    });
    expect(await ok("photos/a.jpg")).toEqual(new Uint8Array([9, 8]));
    expect(urls).toEqual(["https://api.telegram.org/file/bot123:SECRET/photos/a.jpg"]);

    const notFound = telegramFileDownloader("123:SECRET", () =>
      Promise.resolve(new Response("", { status: 404 })),
    );
    const e: unknown = await notFound("x").catch((x: unknown) => x);
    expect(String(e)).toContain("telegram_file_http_404");
    expect(String(e)).not.toContain("SECRET");

    const big = telegramFileDownloader("t", () =>
      Promise.resolve(new Response(new Uint8Array(MAX_RECEIPT_BYTES + 1))),
    );
    await expect(big("x")).rejects.toThrow("telegram_file_too_large");
  });
});
