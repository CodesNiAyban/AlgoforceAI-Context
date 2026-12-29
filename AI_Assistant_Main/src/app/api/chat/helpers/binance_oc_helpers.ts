import { BinanceOCResponse } from "../types";
import { BinanceFuturesClient } from "../utils/binance-fn";

// NOTE: Helpers exclusively for binance oc tool call

/* ───────── errors / constants ───────── */
class ValidationError extends Error {}

export const kvPreview = (id: string) => `preview:binance_oc:${id}`;

export const needStr = (v: unknown, f: string): string => {
  if (typeof v !== "string" || !v.trim())
    throw new ValidationError(`Missing '${f}' on binance o/c.`);
  return v.trim();
};

export const normalizeSymbol = (s: string) =>
  s
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/(?<!USDT)$/, "USDT");

export function toFixedStr(val: number, dp: number): string {
  return Number(val).toFixed(dp);
}
export function roundToDp(val: number, dp: number): { num: number; str: string } {
  const s = toFixedStr(val, dp);
  const n = Number(s);
  return { num: n, str: s };
}

/* type helpers */
export type OCResp = BinanceOCResponse & {
  error?: string;
  avgPrice?: number;
};

/* getOrder retry on -2013 (order not found race) */
export async function getOrderWithRetry(
  client: BinanceFuturesClient,
  symbol: string,
  orderId: number,
  attempts = 20,
  delayMs = 150,
  log?: (m: string, lvl?: "INFO" | "WARN" | "ERROR") => void,
) {
  for (let i = 1; i <= attempts; i++) {
    try {
      return await client.getOrder(symbol, orderId);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      const is2013 =
        msg.includes('"code":-2013') ||
        /-2013/.test(msg) ||
        /order does not exist/i.test(msg);
      if (is2013) {
        if (i === attempts) throw e;
        if (log)
          log(`getOrder ${orderId} -> -2013; retry ${i}/${attempts}`, "WARN");
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw e;
    }
  }
  // should never reach
  throw new Error("getOrderWithRetry exhausted without throwing");
}