// lib/binance-utils.ts
import { createHmac } from "crypto";

const FUTURES_DUAL_URL = "https://fapi.binance.com/fapi/v1/positionSide/dual";
const RECV_WINDOW = 5_000;

/**
 * Fetches whether futures hedge (dual) mode is enabled.
 */
export async function getHedgeMode(): Promise<boolean> {
  const ts = Date.now();
  const qs = `timestamp=${ts}&recvWindow=${RECV_WINDOW}`;
  const signature = createHmac("sha256", process.env.BINANCE_API_SECRET!)
    .update(qs)
    .digest("hex");

  const res = await fetch(`${FUTURES_DUAL_URL}?${qs}&signature=${signature}`, {
    headers: { "X-MBX-APIKEY": process.env.BINANCE_API_KEY! }
  });
  if (!res.ok) throw new Error(`Hedge-mode fetch failed: ${res.status}`);
  const { dualSidePosition } = (await res.json()) as { dualSidePosition: boolean };
  return dualSidePosition;
}

/**
 * Enables or disables futures hedge (dual) mode.
 * @param enable true to turn on hedge-mode, false to turn off
 */
export async function setHedgeMode(enable: boolean): Promise<void> {
  const ts = Date.now();
  // Binance expects dualSidePosition=<true|false> in query for changing
  const qs = `dualSidePosition=${enable}&timestamp=${ts}&recvWindow=${RECV_WINDOW}`;
  const signature = createHmac("sha256", process.env.BINANCE_API_SECRET!)
    .update(qs)
    .digest("hex");

  const res = await fetch(`${FUTURES_DUAL_URL}?${qs}&signature=${signature}`, {
    method: "POST",
    headers: { "X-MBX-APIKEY": process.env.BINANCE_API_KEY! }
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Failed to set hedge-mode: ${res.status} ${body}`);
  }
}
