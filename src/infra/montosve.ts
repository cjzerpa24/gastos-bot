import type { MarketRateSource } from "../app/rates/market-rates";
import { parseMontosveRates } from "../domain/market-rates";
import type { Env } from "../env";

/** BCV USD/EUR + Binance P2P (buy side) in one request. Docs: https://montosve.com/docs/api */
export const MONTOSVE_RATES_URL = "https://api.montosve.com/v1/fx/rates?trade_type=buy";
const TIMEOUT_MS = 10_000;

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** Errors carry only the HTTP status, never the API key or the response body. */
export function montosveSource(
  apiKey: string,
  fetchFn: FetchFn = (input, init) => fetch(input, init),
): MarketRateSource {
  return {
    async fetchLatest() {
      const res = await fetchFn(MONTOSVE_RATES_URL, {
        headers: { "X-API-Key": apiKey, accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`montosve_http_${String(res.status)}`);
      const parsed = parseMontosveRates(await res.json().catch(() => null));
      if (!parsed.ok) throw new Error("montosve_invalid_payload");
      return parsed.value;
    },
  };
}

/** The production source, or null when the secret is not set (the job then does nothing). */
export function marketSourceFromEnv(env: Env): MarketRateSource | null {
  return env.MONTOSVE_API_KEY ? montosveSource(env.MONTOSVE_API_KEY) : null;
}
