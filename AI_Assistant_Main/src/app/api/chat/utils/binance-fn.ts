import prisma from "@/lib/db/prisma";
import Binance from "binance-api-node"; // Spot convenience (memoized)
import crypto from "crypto";
import type { FuturesExchangeInfo } from "../types";

/**
 * Spot client cache (by redisName/binanceName, lowercased)
 */
const spotClients = new Map<string, ReturnType<typeof Binance>>();

export async function getBinance(
  identifier: string,
): Promise<ReturnType<typeof Binance>> {
  const key = identifier.toLowerCase();
  if (spotClients.has(key)) return spotClients.get(key)!;

  const account = await prisma.account.findFirst({
    where: { OR: [{ redisName: key }, { binanceName: key }] },
    select: { keyName: true, secretName: true },
  });
  if (!account) throw new Error(`Account '${identifier}' not found in Prisma.`);

  const apiKey = process.env[account.keyName];
  const apiSecret = process.env[account.secretName];
  if (!apiKey || !apiSecret) {
    throw new Error(
      `Environment variables ${account.keyName}/${account.secretName} are missing.`,
    );
  }

  // Do NOT log credentials
  const client = Binance({ apiKey, apiSecret });
  spotClients.set(key, client);
  return client;
}

/* ---------------------- Futures REST Client ---------------------- */

export interface BinanceFuturesClientOptions {
  apiKey: string;
  apiSecret: string;
  baseURL?: string; // default: https://fapi.binance.com
}

export type PositionRisk = {
  symbol: string;
  positionSide: "BOTH" | "LONG" | "SHORT";
  positionAmt: string; // signed in ONE-WAY, use abs() for hedge sides
  entryPrice: string;
  updateTime: number;
};

export class BinanceFuturesClient {
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private readonly baseURL: string;

  constructor(options: BinanceFuturesClientOptions) {
    this.apiKey = options.apiKey;
    this.apiSecret = options.apiSecret;
    this.baseURL = options.baseURL ?? "https://fapi.binance.com";
  }

  private buildQuery(
    params: Record<string, string | number | boolean | undefined>,
  ): string {
    const entries = Object.entries(params).filter(([, v]) => v !== undefined);
    return new URLSearchParams(
      entries.reduce<Record<string, string>>((acc, [k, v]) => {
        acc[k] = String(v);
        return acc;
      }, {}),
    ).toString();
  }

  private sign(
    params: Record<string, string | number | boolean | undefined>,
  ): string {
    const query = this.buildQuery(params);
    const signature = crypto
      .createHmac("sha256", this.apiSecret)
      .update(query)
      .digest("hex");
    return `${query}&signature=${signature}`;
  }

  private async request<T>(path: string, method: "GET" | "POST" = "GET"): Promise<T> {
    const res = await fetch(`${this.baseURL}${path}`, {
      method,
      headers: { "X-MBX-APIKEY": this.apiKey },
    });

    if (!res.ok) {
      // Binance error payload is JSON or text; surface raw for debugging
      let body: string;
      try {
        body = await res.text();
      } catch {
        body = "<no-body>";
      }
      throw new Error(`Binance API ${method} ${path} failed: ${res.status} ${body}`);
    }
    // Endpoints here always return JSON
    return (await res.json()) as T;
  }

  /* ------------------------- Public Endpoints ------------------------- */

  public getExchangeInfo() {
    return this.request<FuturesExchangeInfo>("/fapi/v1/exchangeInfo");
  }

  public get24hrTicker(symbol: string) {
    const qp = this.buildQuery({ symbol });
    return this.request<{ symbol: string; lastPrice: string }>(
      `/fapi/v1/ticker/24hr?${qp}`,
    );
  }

  public async changeLeverage(symbol: string, leverage: number): Promise<void> {
    const qp = this.sign({ symbol, leverage, timestamp: Date.now() });
    await this.request(`/fapi/v1/leverage?${qp}`, "POST");
  }

  /**
   * Position Risk v3 – hedge/one-way aware. Only returns symbols with positions/open orders.
   * https://binance-docs.github.io/apidocs/futures/en/#position-information-v3-user_data
   */
  public getPositionRisk(symbol?: string) {
    const qp = this.sign({ ...(symbol ? { symbol } : {}), timestamp: Date.now() });
    return this.request<PositionRisk[]>(`/fapi/v3/positionRisk?${qp}`);
  }

  /**
   * MARKET order.
   * In Hedge Mode, Binance rejects reduceOnly on /fapi/v1/order; include it only for positionSide='BOTH'.
   * Accept string quantities to preserve precision (avoid IEEE-754 tails).
   */
  public async createOrder(params: {
    symbol: string;
    side: "BUY" | "SELL";
    type: "MARKET";
    positionSide: "LONG" | "SHORT" | "BOTH";
    quantity: number | string;
    reduceOnly?: boolean;
    newClientOrderId?: string;
    recvWindow?: number;
  }) {
    const { reduceOnly, ...rest } = params;
    const qp = this.sign({
      ...rest,
      ...(rest.positionSide === "BOTH" && reduceOnly !== undefined
        ? { reduceOnly }
        : {}),
      timestamp: Date.now(),
    });
    return this.request<{ orderId: number }>(`/fapi/v1/order?${qp}`, "POST");
  }

  public getOrder(symbol: string, orderId: number) {
    const qp = this.sign({ symbol, orderId, timestamp: Date.now() });
    return this.request<{ avgPrice: string }>(`/fapi/v1/order?${qp}`);
  }
}
