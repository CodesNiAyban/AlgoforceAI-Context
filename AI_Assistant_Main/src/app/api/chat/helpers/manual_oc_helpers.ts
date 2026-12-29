import {
  ceilToStep,
} from "../helpers/all-helpers"

/* ───────── errors ───────── */
class ValidationError extends Error {}

/* ───────── percent parsing (pair-level only) ───────── */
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

  // If not explicitly tagged as percent AND value looks like 0 < x <= 1 → ambiguous.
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

/* ───────── exchangeInfo precision helpers ───────── */

export type Filter =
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

export interface ExchangeInfoSymbolEx {
  symbol: string;
  quantityPrecision: number;
  filters: Filter[];
}
export interface ExchangeInfoEx {
  symbols: ExchangeInfoSymbolEx[];
}

export function extractQtyParams(sym: ExchangeInfoSymbolEx): {
  stepSize: number;
  minQty: number;
  minNotional: number;
  quantityPrecision: number;
} {
  const f = (t: Filter["filterType"]) =>
    sym.filters.find((x) => x.filterType === t);

  const marketLot = f("MARKET_LOT_SIZE") as
    | Extract<Filter, { filterType: "MARKET_LOT_SIZE" }>
    | undefined;
  const lot = f("LOT_SIZE") as
    | Extract<Filter, { filterType: "LOT_SIZE" }>
    | undefined;
  const minNotional = f("MIN_NOTIONAL") as
    | Extract<Filter, { filterType: "MIN_NOTIONAL" }>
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
    quantityPrecision: sym.quantityPrecision,
  };
}

export async function fetchSymbolPrecisions(syms: string[]): Promise<
  Record<
    string,
    {
      stepSize: number;
      minQty: number;
      minNotional: number;
      quantityPrecision: number;
    }
  >
> {
  const res = await fetch("https://fapi.binance.com/fapi/v1/exchangeInfo");
  const info = (await res.json()) as ExchangeInfoEx;
  const out: Record<
    string,
    {
      stepSize: number;
      minQty: number;
      minNotional: number;
      quantityPrecision: number;
    }
  > = {};
  for (const s of syms) {
    const si = info.symbols.find((x) => x.symbol === s);
    if (!si) throw new ValidationError(`Symbol ${s} not found in exchangeInfo`);
    out[s] = extractQtyParams(si);
  }
  return out;
}

/* ───────── quantization (round → if zero/min then ceil; clamp) ───────── */

export function roundToStep(value: number, step: number): number {
  if (step <= 0) return value;

  const units = Math.round(value / step);
  const final = units * step;

  // Infer number of decimal places from step (e.g. 0.1 → 1, 0.001 → 3)
  const decimals = step.toString().split(".")[1]?.length ?? 0;

  // Round final to that many decimals
  const rounded = Number(final.toFixed(decimals));

  return rounded;
}
export function quantizeCloseQty(params: {
  qtyPercentageToBeReducedQty: number;
  stepSize: number;
  minQty: number;
  liveAbsQty: number;
}): { absQty: number; bumped: boolean; note?: string } {
  const { qtyPercentageToBeReducedQty, stepSize, minQty, liveAbsQty } = params;

  let q = roundToStep(qtyPercentageToBeReducedQty, stepSize);
  let bumped = false;
  console.log("step", stepSize);

  // If rounding would zero out a non-zero target, ceil to minimum step.
  if (q <= 0 && qtyPercentageToBeReducedQty > 0) {
    console.log("step1", stepSize);

    q = ceilToStep(qtyPercentageToBeReducedQty, stepSize);
    bumped = true;
  }

  // Respect minQty (if Binance publishes one for the symbol)
  if (q < minQty && q > 0) {
    console.log("step2", stepSize);

    const desired = Math.max(minQty, q);
    q = ceilToStep(desired, stepSize);
    bumped = true;
  }

  // Never exceed live amount
  if (q > liveAbsQty) {
    console.log("step3", stepSize);

    q = liveAbsQty;
  }

  const note = bumped ? "bumped by ceil to meet step/minQty" : undefined;
  return { absQty: q, bumped, note };
}

/* ───────── small helpers ───────── */
export function computeMinQtyForNotional(
  minNotional: number,
  price: number,
  step: number,
): number {
  if (minNotional <= 0 || price <= 0) return 0;
  return ceilToStep(minNotional / price, step);
}