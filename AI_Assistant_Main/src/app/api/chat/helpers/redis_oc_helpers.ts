import {
  FuturesExchangeInfo,
  RedisOCResponse,
} from "../types";

import {
  ceilToStep,
} from "../helpers/all-helpers"

// NOTE: Helpers exclusively for redis oc tool call
/* ───────── errors ───────── */
class ValidationError extends Error {}

/* ───────── percent parsing (strict) ───────── */
export function parseReducePct(
  raw: number | string | undefined,
  isPercentFlag?: boolean,
): { frac: number; label: string } {
  if (raw === undefined || raw === null) {
    throw new ValidationError("reducePct is required for mode REDUCE");
  }
  const s = String(raw).trim();
  const tagged = /(%|percent|precent|pct)\b/i.test(s) || Boolean(isPercentFlag);
  const numeric = Number(s.replace(/[^\d.\-]/g, ""));
  if (!Number.isFinite(numeric))
    throw new ValidationError("reducePct is not a number");

  if (!tagged && numeric > 0 && numeric <= 1) {
    throw new ValidationError(
      "Ambiguous reducePct. Did you mean 30% or 0.30%? Add '%' or 'percent'.",
    );
  }
  const frac = numeric / 100;
  if (frac <= 0)
    throw new ValidationError("Partial close percent must be > 0%");
  if (frac > 1)
    throw new ValidationError("Partial close percent cannot exceed 100%");
  const label = `${(frac * 100).toFixed(4).replace(/\.?0+$/, "")}%`;
  return { frac, label };
}

/* ───────── precision helpers from exchangeInfo filters ───────── */
export type FuturesFilter =
  | {
      filterType: "PRICE_FILTER";
      maxPrice: string;
      minPrice: string;
      tickSize: string;
    }
  | { filterType: "LOT_SIZE"; maxQty: string; minQty: string; stepSize: string }
  | {
      filterType: "MARKET_LOT_SIZE";
      maxQty: string;
      minQty: string;
      stepSize: string;
    }
  | { filterType: "MIN_NOTIONAL"; notional: string }
  | {
      filterType: "PERCENT_PRICE";
      multiplierUp: string;
      multiplierDown: string;
      multiplierDecimal: string;
    }
  | { filterType: "MAX_NUM_ORDERS"; limit: number }
  | { filterType: "MAX_NUM_ALGO_ORDERS"; limit: number };

export function extractQtyParams(
  exch: FuturesExchangeInfo,
  sym: string,
): { stepSize: number; minQty: number; minNotional: number } {
  const si = exch.symbols.find((x) => x.symbol === sym);
  if (!si) throw new ValidationError(`Symbol ${sym} not found in exchangeInfo`);
  const f = (t: FuturesFilter["filterType"]) =>
    (si.filters as FuturesFilter[]).find((x) => x.filterType === t);

  const marketLot = f("MARKET_LOT_SIZE") as
    | Extract<FuturesFilter, { filterType: "MARKET_LOT_SIZE" }>
    | undefined;
  const lot = f("LOT_SIZE") as
    | Extract<FuturesFilter, { filterType: "LOT_SIZE" }>
    | undefined;
  const minNotional = f("MIN_NOTIONAL") as
    | Extract<FuturesFilter, { filterType: "MIN_NOTIONAL" }>
    | undefined;

  const stepSizeStr = (marketLot?.stepSize ?? lot?.stepSize ?? "0").trim();
  const minQtyStr = (marketLot?.minQty ?? lot?.minQty ?? "0").trim();
  const stepSize = Number(stepSizeStr);
  const minQty = Number(minQtyStr);
  const minNot = Number((minNotional?.notional ?? "0").trim());

  return {
    stepSize: Number.isFinite(stepSize) && stepSize > 0 ? stepSize : 0,
    minQty: Number.isFinite(minQty) && minQty > 0 ? minQty : 0,
    minNotional: Number.isFinite(minNot) && minNot > 0 ? minNot : 0,
  };
}

/* ───────── rounding helpers (round→ceil→clamp) ───────── */
function roundToStep(value: number, step: number): number {
  if (step <= 0) return value;
  const units = Math.round(value / step);
  return units * step;
}
export function quantizeCloseQty(params: {
  targetAbsQty: number;
  stepSize: number;
  minQty: number;
  liveAbsQty: number;
}): { absQty: number; bumped: boolean; note?: string } {
  const { targetAbsQty, stepSize, minQty, liveAbsQty } = params;

  let q = roundToStep(targetAbsQty, stepSize);
  let bumped = false;

  if (q <= 0 && targetAbsQty > 0) {
    q = ceilToStep(targetAbsQty, stepSize);
    bumped = true;
  }
  if (q < minQty && q > 0) {
    q = ceilToStep(Math.max(minQty, q), stepSize);
    bumped = true;
  }
  if (q > liveAbsQty) q = liveAbsQty;

  const note = bumped ? "bumped by ceil to meet step/minQty" : undefined;
  return { absQty: q, bumped, note };
}

/* ───────── response extension ───────── */
export interface RedisOCResponseExt extends RedisOCResponse {
  symbol1: string;
  symbol2: string;
  price: number;
  leverage: string;
  pnl: string;
  summary: string;
}