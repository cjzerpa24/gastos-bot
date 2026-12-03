/** Largest file the bot downloads for OCR (Telegram photos are usually 100–300 KB). */
export const MAX_RECEIPT_BYTES = 1_500_000;

/**
 * Downloads a file the bot received (`getFile` → `file_path`). The URL contains the bot token,
 * so errors only carry the HTTP status, never the URL.
 */
export function telegramFileDownloader(
  token: string,
  fetchFn: (url: string) => Promise<Response> = (u) => fetch(u),
) {
  return async (filePath: string): Promise<Uint8Array> => {
    const res = await fetchFn(`https://api.telegram.org/file/bot${token}/${filePath}`);
    if (!res.ok) throw new Error(`telegram_file_http_${String(res.status)}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX_RECEIPT_BYTES) throw new Error("telegram_file_too_large");
    return bytes;
  };
}
