/* ------------------------------------------------------------------
 *  symbol_meta – strict lot-size / notional cache (no `any`)
 * ------------------------------------------------------------------ */

import { getRedis } from "@/lib/redis/redis";
import { getBinance } from "@/app/api/chat/utils/binance-fn";

/* ---------- strict Exchange-Info typings ---------- */
interface FilterLotSize {
  filterType: "LOT_SIZE";
  stepSize: string;
}
interface FilterMinNotional {
  filterType: "MIN_NOTIONAL";
  notional: string;
}
type Filter =
  | FilterLotSize
  | FilterMinNotional
  | { filterType: string; [k: string]: unknown };

interface SymbolInfo {
  symbol: string;
  pricePrecision: number;
  filters: Filter[];
}
interface FuturesExchangeInfo {
  symbols: SymbolInfo[];
}

/* ---------- cached output ---------- */
export interface SymbolMeta {
  stepSize: number; // qty increment
  minNotional: number; // quote precision
  pricePrecision: number; // price dp
}

/* ---------- redis cache ---------- */
const CACHE_KEY = "binance_symbol_meta"; // HASH
const TTL = 60 * 60 * 12; // 12 h

export async function loadSymbolMeta(
  accountRedisName: string,
  symbol: string,
): Promise<SymbolMeta> {
  const redis = await getRedis();

  /* 1️⃣  fast path – Redis */
  const cached = await redis.hGet(CACHE_KEY, symbol);
  if (cached) return JSON.parse(cached) as SymbolMeta;

  /* 2️⃣  query Binance once */
  const info = (await getBinance(accountRedisName).then((c) =>
    c.futuresExchangeInfo(),
  )) as FuturesExchangeInfo;

  const spec = info.symbols.find((s) => s.symbol === symbol);
  if (!spec) throw new Error(`Symbol ${symbol} not in exchangeInfo`);

  /* pull out the 2 filters we need */
  const lot = spec.filters.find(
    (f): f is FilterLotSize => f.filterType === "LOT_SIZE",
  );
  const min = spec.filters.find(
    (f): f is FilterMinNotional => f.filterType === "MIN_NOTIONAL",
  );
  if (!lot || !min)
    throw new Error(`Filters missing for ${symbol} (LOT_SIZE / MIN_NOTIONAL)`);

  const meta: SymbolMeta = {
    stepSize: parseFloat(lot.stepSize),
    minNotional: parseFloat(min.notional),
    pricePrecision: spec.pricePrecision,
  };

  /* 3️⃣  cache & expire */
  await redis.hSet(CACHE_KEY, { [symbol]: JSON.stringify(meta) });
  await redis.expire(CACHE_KEY, TTL);

  return meta;
}
