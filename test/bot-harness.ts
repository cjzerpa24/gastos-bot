import { env } from "cloudflare:workers";
import type { BotConfig, Transformer } from "grammy";
import type { MarketRateSource } from "../src/app/rates/market-rates";
import type { ReceiptOcr } from "../src/app/receipts/scan-receipt";
import { createBot } from "../src/bot/bot";
import type { BotContext } from "../src/bot/context";
import { buildDeps } from "../src/infra/d1/deps";
import { createWorker } from "../src/worker";

export const botInfo = {
  id: 42,
  is_bot: true,
  first_name: "Gastos",
  username: "gastos_test_bot",
  can_join_groups: false,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
  can_connect_to_business: false,
  has_main_web_app: false,
} as unknown as NonNullable<BotConfig<BotContext>["botInfo"]>;

export interface ApiCall {
  method: string;
  payload: Record<string, unknown>;
}

let updateId = 1;
let messageId = 5000;

/** A worker wired to a bot whose Bot API calls are intercepted (never hits Telegram). */
export function makeHarness(
  opts: {
    now?: () => Date;
    market?: MarketRateSource;
    /** Receipt OCR fake; photos are "not enabled" without it. */
    ocr?: ReceiptOcr;
  } = {},
) {
  /** Files "downloaded" by the bot, by file_path. */
  const downloads: string[] = [];
  const calls: ApiCall[] = [];
  const transformer: Transformer = (_prev, method, payload) => {
    const p = payload as unknown as Record<string, unknown>;
    calls.push({ method, payload: p });
    const result =
      method === "getFile"
        ? { file_id: p.file_id, file_unique_id: "u", file_path: `photos/${String(p.file_id)}.jpg` }
        : method === "sendMessage" || method === "sendDocument"
          ? {
              message_id: ++messageId,
              date: 0,
              chat: { id: p.chat_id, type: "private" },
              text: p.text,
            }
          : true;
    return Promise.resolve({ ok: true, result } as never);
  };
  const worker = createWorker(
    (e, publicUrl, background) =>
      createBot({
        publicUrl,
        background,
        ocr: opts.ocr ?? null,
        downloadFile: (path) => {
          downloads.push(path);
          return Promise.resolve(new TextEncoder().encode(`image:${path}`));
        },
        token: e.BOT_TOKEN,
        botInfo,
        transformer,
        makeDeps: () => buildDeps(e, opts.now),
      }),
    (e) => buildDeps(e, opts.now),
    () => opts.market ?? null,
  );

  async function post(update: unknown, secret: string | null = env.WEBHOOK_SECRET) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (secret !== null) headers["X-Telegram-Bot-Api-Secret-Token"] = secret;
    return worker.fetch(
      new Request("https://bot.example.com/webhook", {
        method: "POST",
        headers,
        body: JSON.stringify(update),
      }),
      env,
    );
  }

  function message(tg: number, extra: Record<string, unknown>) {
    return {
      update_id: ++updateId,
      message: {
        message_id: ++messageId,
        date: Math.floor(Date.now() / 1000),
        chat: { id: tg, type: "private", first_name: "Ana" },
        from: { id: tg, is_bot: false, first_name: "Ana" },
        ...extra,
      },
    };
  }

  /** Sends a text message; returns the replies (sendMessage texts) produced by it. */
  async function text(tg: number, body: string) {
    const start = calls.length;
    const entities = body.startsWith("/")
      ? [{ type: "bot_command", offset: 0, length: body.split(/\s/)[0]!.length }]
      : undefined;
    const update = message(tg, { text: body, ...(entities ? { entities } : {}) });
    const res = await post(update);
    return { res, update, calls: calls.slice(start), replies: repliesFrom(calls.slice(start)) };
  }

  /** Sends a photo (Telegram sizes, smallest first) or, with `document`, an image file. */
  async function photo(
    tg: number,
    fileId: string,
    opts2: { document?: { mime_type: string; file_size?: number }; sizes?: number[] } = {},
  ) {
    const start = calls.length;
    const update = opts2.document
      ? message(tg, { document: { file_id: fileId, file_unique_id: "d", ...opts2.document } })
      : message(tg, {
          photo: (opts2.sizes ?? [5_000, 90_000]).map((size, i) => ({
            file_id: `${fileId}${i === (opts2.sizes ?? [0, 0]).length - 1 ? "" : `-s${String(i)}`}`,
            file_unique_id: `p${String(i)}`,
            width: 320 * (i + 1),
            height: 480 * (i + 1),
            file_size: size,
          })),
        });
    const res = await post(update);
    return { res, update, calls: calls.slice(start), replies: repliesFrom(calls.slice(start)) };
  }

  async function contact(tg: number, phone: string, userId: number = tg) {
    const start = calls.length;
    const update = message(tg, {
      contact: { phone_number: phone, first_name: "Ana", user_id: userId },
    });
    const res = await post(update);
    return { res, update, calls: calls.slice(start), replies: repliesFrom(calls.slice(start)) };
  }

  async function callback(tg: number, data: string, messageIdOfButton = 1) {
    const start = calls.length;
    const update = {
      update_id: ++updateId,
      callback_query: {
        id: String(++messageId),
        chat_instance: "x",
        data,
        from: { id: tg, is_bot: false, first_name: "Ana" },
        message: {
          message_id: messageIdOfButton,
          date: 0,
          chat: { id: tg, type: "private", first_name: "Ana" },
          from: { id: 42, is_bot: true, first_name: "Gastos" },
          text: "x",
        },
      },
    };
    const res = await post(update);
    return { res, calls: calls.slice(start), replies: repliesFrom(calls.slice(start)) };
  }

  return { calls, post, text, contact, callback, message, worker, photo, downloads };
}

function repliesFrom(calls: ApiCall[]): string[] {
  return calls
    .filter((c) => c.method === "sendMessage" || c.method === "editMessageText")
    .map((c) => String(c.payload.text));
}

export type Harness = ReturnType<typeof makeHarness>;

/** Registers + logs in a fresh user through the bot. Returns its Telegram id. */
export async function registerViaBot(
  h: Harness,
  tg: number,
  password = "Gastos2026",
  fullName = "⏭ Omitir",
) {
  await h.text(tg, "/registro");
  await h.text(tg, "INVITE123");
  await h.text(tg, `user${tg}@example.com`);
  await h.text(tg, fullName);
  await h.text(tg, password);
  const r = await h.text(tg, password);
  if (!r.replies.some((t) => t.startsWith("✅ Cuenta creada"))) {
    throw new Error(`registration failed: ${r.replies.join(" | ")}`);
  }
  return tg;
}
