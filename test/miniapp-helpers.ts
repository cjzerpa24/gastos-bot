import { signInitData } from "../src/miniapp/init-data";

/** Builds a signed initData string, like Telegram does. */
export async function makeInitData(fields: Record<string, string>, token: string): Promise<string> {
  const p = new URLSearchParams(fields);
  p.set("hash", await signInitData(p, token));
  return p.toString();
}

export function initDataFor(
  telegramUserId: number,
  token: string,
  authDate = Math.floor(Date.now() / 1000),
) {
  return makeInitData(
    {
      auth_date: String(authDate),
      user: JSON.stringify({ id: telegramUserId, first_name: "Ana" }),
    },
    token,
  );
}
