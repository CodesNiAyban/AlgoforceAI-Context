// src/app/api/chat/autofix_mismatch_fn.ts
import prisma from "@/lib/db/prisma";
import type { ChatCompletionTool } from "openai/resources";
import {
  AutofixArgs,
  BinanceOCArgs,
  FixPlanEntry,
  PairLegComparison,
  SimilarInfo,
} from "../types";
import { logWithLevel } from "../utils/tool-utils";
import { compareSingleAccount } from "./compare-positions-fn";
import { randomUUID } from "crypto";
import { getRedis } from "@/lib/redis/redis";
import { handleBinanceOpenClose } from "./binance-oc-fn";

/* -------------------------------------------------------------------------- */
/*                               OpenAI tool spec                             */
/* -------------------------------------------------------------------------- */

export const autofixMismatchSpec: ChatCompletionTool = {
  type: "function",
  function: {
    name: "autofix_mismatch",
    description:
      "Detect quantity/leverage mismatches between Redis and Binance and optionally fix them.\n" +
      "Call once without confirm=true to preview, then again with confirm=true & previewId to execute.",
    parameters: {
      type: "object",
      properties: {
        accounts: { type: "array", items: { type: "string" }, nullable: true },
        all: { type: "boolean", default: false, nullable: true },
        previewId: { type: "string" },
        confirm: { type: "boolean", default: false },
      },
      required: [],
    },
  },
};

/* -------------------------------------------------------------------------- */
/*                          Precision + notional helpers                      */
/*   (Keep local to avoid cross-module coupling; mirrors manual_open_close)   */
/* -------------------------------------------------------------------------- */

type Filter =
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

interface ExchangeInfoSymbolEx {
  symbol: string;
  quantityPrecision: number;
  filters: Filter[];
}
interface ExchangeInfoEx {
  symbols: ExchangeInfoSymbolEx[];
}

type PrecisionInfo = {
  stepSize: number;
  minQty: number;
  minNotional: number;
  quantityPrecision: number;
};

type TickerLike = { symbol: string; lastPrice: string };

function extractQtyParams(sym: ExchangeInfoSymbolEx): PrecisionInfo {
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

async function fetchSymbolPrecisions(
  syms: string[],
): Promise<Record<string, PrecisionInfo>> {
  // Binance returns *all* symbols; single fetch per account plan is cheap.
  const res = await fetch("https://fapi.binance.com/fapi/v1/exchangeInfo");
  const info = (await res.json()) as ExchangeInfoEx;

  const map: Record<string, PrecisionInfo> = {};
  for (const s of syms) {
    const si = info.symbols.find((x) => x.symbol === s);
    if (!si) throw new Error(`Symbol ${s} not found in exchangeInfo`);
    map[s] = extractQtyParams(si);
  }
  return map;
}

async function fetchPrices(
  syms: string[],
): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  await Promise.all(
    syms.map(async (s) => {
      const r = await fetch(
        `https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${s}`,
      );
      const d = (await r.json()) as TickerLike;
      out[s] = Number(d.lastPrice);
    }),
  );
  return out;
}

function decimalsFromStep(step: number): number {
  const s = step.toString();
  const i = s.indexOf(".");
  return i === -1 ? 0 : s.length - i - 1;
}

function roundToStep(value: number, step: number): number {
  if (step <= 0) return value;
  const units = Math.round(value / step);
  const final = units * step;
  const dec = decimalsFromStep(step);
  return Number(final.toFixed(dec));
}

function ceilToStep(value: number, step: number): number {
  if (step <= 0) return value;
  const units = Math.ceil(value / step);
  const final = units * step;
  const dec = decimalsFromStep(step);
  return Number(final.toFixed(dec));
}

function computeMinQtyForNotional(
  minNotional: number,
  price: number,
  step: number,
): number {
  if (minNotional <= 0 || price <= 0) return 0;
  return ceilToStep(minNotional / price, step);
}

function quantizeForExchange(
  desiredAbs: number,
  px: number,
  prec: PrecisionInfo,
): {
  qty: number;
  skipped: boolean;
  bumpedFrom?: number;
  bumpedTo?: number;
  note?: string;
} {
  const { stepSize, minQty, minNotional, quantityPrecision } = prec;
  if (desiredAbs <= 0) {
    return { qty: 0, skipped: true, note: "non-positive desired qty" };
  }

  let q = roundToStep(desiredAbs, stepSize);
  if (q <= 0) {
    // if rounding obliterates intent, try minimal positive granularity
    q = ceilToStep(desiredAbs, stepSize);
  }
  if (q <= 0) {
    return { qty: 0, skipped: true, note: "rounds to 0 at step size" };
  }

  // Enforce minQty and minNotional
  const minByNotional = computeMinQtyForNotional(minNotional, px, stepSize);
  const minAllowed = Math.max(minQty, minByNotional);
  if (minAllowed > 0 && q < minAllowed) {
    const bumpedFrom = q;
    const bumpedTo = ceilToStep(minAllowed, stepSize);
    q = bumpedTo;
    const dec = Math.max(quantityPrecision, decimalsFromStep(stepSize));
    q = Number(q.toFixed(dec));
    return {
      qty: q,
      skipped: false,
      bumpedFrom,
      bumpedTo,
      note: "auto-bumped to satisfy MIN_QTY/MIN_NOTIONAL",
    };
  }

  const dec = Math.max(quantityPrecision, decimalsFromStep(stepSize));
  q = Number(q.toFixed(dec));
  return { qty: q, skipped: false };
}

/* -------------------------------------------------------------------------- */
/*                                   Logic                                    */
/* -------------------------------------------------------------------------- */

const QTY_TOLERANCE = 0.01; // still used as "noise" guard; step-size ultimately rules
const makePreviewKey = (id: string) => `preview:autofix:${id}`;
const signedDelta = (r: number, b: number, s: "LONG" | "SHORT") =>
  s === "LONG" ? r - b : b - r;

const buildFix = (
  account: string,
  symbol: string,
  side: "LONG" | "SHORT",
  leverage: number,
  qty: number,
  op: "open" | "close",
): BinanceOCArgs => ({
  operation: op,
  account,
  symbol,
  positionSide: side,
  leverage,
  qty: Math.abs(qty),
  orderType: "MARKET",
});

function relayOrWrap(
  raw: string,
  prefix: string,
  lvl: "DEBUG" | "INFO" | "WARN" | "ERROR" = "DEBUG",
  push?: (l: string) => void,
) {
  if (/^\[[A-Z]+\]/.test(raw)) {
    if (push) push(raw);
  } else {
    logWithLevel(`${prefix} ${raw}`, lvl, push);
  }
}

async function planFixesForAccount(
  user: {
    id: string;
    userName: string;
    email: string;
    imageUrl: string;
    firstName?: string;
    lastName?: string;
    role: string;
  },
  assistantId: string,
  accountId: string,
  push?: (l: string) => void,
): Promise<FixPlanEntry | null> {
  const dbg = (
    msg: string,
    lvl: "DEBUG" | "INFO" | "WARN" | "ERROR" = "DEBUG",
  ) => relayOrWrap(msg, `[${accountId}]`, lvl, push);

  const cmp = await compareSingleAccount(user, assistantId, accountId, dbg);

  // Collect unique symbols we might trade for precision+price fetch
  const symbols = new Set<string>();
  for (const { legs } of Object.values(cmp.comparison) as Array<{
    legs: PairLegComparison[];
    similar?: SimilarInfo;
  }>) {
    if (legs[0]?.symbol) symbols.add(legs[0].symbol);
  }
  const syms = [...symbols];
  const [precisions, prices] = await Promise.all([
    fetchSymbolPrecisions(syms),
    fetchPrices(syms),
  ]);

  const fixes: BinanceOCArgs[] = [];

  for (const { legs, similar } of Object.values(cmp.comparison) as Array<{
    legs: PairLegComparison[];
    similar?: SimilarInfo;
  }>) {
    const leg = legs[0];
    const sym = leg.symbol;
    const side = leg.side;
    const prec = precisions[sym];
    const px = prices[sym];

    const binQty = parseFloat(
      leg.binance?.match(/(-?\d+(?:\.\d+)?)/)?.[1] ?? "0",
    );
    const deltaRaw = signedDelta(leg.qty, binQty, side);
    const qtyMismatch = Math.abs(deltaRaw) > QTY_TOLERANCE;
    const binLev = parseInt(
      leg.binance?.match(/x(\d+)/)?.[1] ?? `${leg.lev}`,
      10,
    );
    const levMismatch = leg.lev !== binLev;

    // --- Quantity mismatches ------------------------------------------------
    if (qtyMismatch) {
      const op: "open" | "close" = deltaRaw > 0 ? "open" : "close";

      // Similar pairs (aggregate deltas), quantize each shard independently
      if (similar && similar.pairs.length > 1) {
        for (const p of similar.pairs) {
          const qz = quantizeForExchange(Math.abs(p.qty), px, prec);
          if (qz.skipped) {
            dbg(
              `⚠️ ${sym} ${side}: planned shard ${p.qty} rounds to 0 at step ${prec.stepSize}. Skipping.`,
              "WARN",
            );
            continue;
          }
          if (qz.bumpedFrom && qz.bumpedTo && qz.bumpedTo > qz.bumpedFrom) {
            dbg(
              `ℹ️ ${sym} ${side}: bumped ${qz.bumpedFrom} → ${qz.bumpedTo} to satisfy exchange.`,
              "INFO",
            );
          }
          fixes.push(buildFix(accountId, sym, side, leg.lev, qz.qty, op));
        }
      } else {
        const qz = quantizeForExchange(Math.abs(deltaRaw), px, prec);
        if (qz.skipped) {
          // If tiny deltas collapse under stepSize, we do nothing (can't represent on exchange)
          dbg(
            `⚠️ ${sym} ${side}: delta ${deltaRaw} shrinks to 0 at step ${prec.stepSize}. No fix possible.`,
            "WARN",
          );
        } else {
          if (qz.bumpedFrom && qz.bumpedTo && qz.bumpedTo > qz.bumpedFrom) {
            dbg(
              `ℹ️ ${sym} ${side}: bumped ${qz.bumpedFrom} → ${qz.bumpedTo} to satisfy MIN_QTY/MIN_NOTIONAL.`,
              "INFO",
            );
          }
          fixes.push(buildFix(accountId, sym, side, leg.lev, qz.qty, op));
        }
      }
    }

    // --- Leverage mismatches ------------------------------------------------
    if (!qtyMismatch && levMismatch) {
      // Close the live Binance qty (quantized) then reopen at target leverage
      const liveAbs = Math.abs(binQty);
      if (liveAbs > QTY_TOLERANCE) {
        const qClose = quantizeForExchange(liveAbs, px, prec);
        if (!qClose.skipped && qClose.qty > 0) {
          fixes.push(
            buildFix(accountId, sym, side, binLev, qClose.qty, "close"),
          );
        } else {
          dbg(
            `⚠️ ${sym} ${side}: live qty ${liveAbs} collapses at step ${prec.stepSize}; cannot close for leverage reset.`,
            "WARN",
          );
        }
      }
      // Re-open at desired leverage with the same *quantized* size
      const qOpen = quantizeForExchange(liveAbs, px, prec);
      if (!qOpen.skipped && qOpen.qty > 0) {
        fixes.push(buildFix(accountId, sym, side, leg.lev, qOpen.qty, "open"));
      } else {
        dbg(
          `⚠️ ${sym} ${side}: reopen qty ${liveAbs} collapses at step ${prec.stepSize}; leverage fix skipped.`,
          "WARN",
        );
      }
    }
  }

  return fixes.length ? { account: accountId, fixes } : null;
}

/* -------------------------------------------------------------------------- */
/*                              Execution pipeline                             */
/* -------------------------------------------------------------------------- */

type ExecOutcome = {
  account: string;
  symbol: string;
  positionSide: "LONG" | "SHORT";
  operation: "open" | "close";
  qty: number;
  leverage: number;
  ok: boolean;
  orderId?: number;
  error?: string;
};

export async function handleAutofixMismatch(
  user: {
    id: string;
    userName: string;
    email: string;
    imageUrl: string;
    role: string;
  },
  assistantMessageId: string,
  args: AutofixArgs,
  push?: (l: string) => void,
): Promise<string> {
  const log = (m: string, lvl: "INFO" | "ERROR" = "INFO") =>
    logWithLevel(`[autofix] ${m}`, lvl, push);

  const { accounts, all = false, confirm = false, previewId } = args;
  const hasAccounts = Array.isArray(accounts) && accounts.length > 0;
  if ((hasAccounts && all) || (!hasAccounts && !all)) {
    return JSON.stringify({
      success: false,
      error: "Specify accounts OR all:true.",
    });
  }

  const targets = all
    ? (await prisma.account.findMany({ select: { redisName: true } })).map(
        (a) => a.redisName,
      )
    : (accounts as string[]);

  if (!targets.length) {
    return JSON.stringify({ success: true, message: "No accounts found." });
  }

  const plans = (
    await Promise.all(
      targets.map((id) =>
        planFixesForAccount(user, assistantMessageId, id, push),
      ),
    )
  ).filter((p): p is FixPlanEntry => p !== null);

  if (!plans.length) {
    return JSON.stringify({
      success: true,
      message: "No mismatches detected.",
    });
  }

  const totalFixes = plans.reduce((t, p) => t + p.fixes.length, 0);
  const redis = await getRedis();

  // PREVIEW
  if (!confirm && !previewId) {
    const id = randomUUID();
    await redis.set(
      makePreviewKey(id),
      JSON.stringify({ userId: user.id, targets, plans }),
      { EX: 300 },
    );
    return JSON.stringify({
      success: true,
      previewId: id,
      confirm: false,
      summary: `Prepared ${totalFixes} action(s) across ${plans.length} account(s).`,
      plan: plans,
    });
  }

  // CONFIRM
  if (!previewId) {
    return JSON.stringify({
      success: false,
      error: "`previewId` required when confirm=true.",
    });
  }

  const cached = await redis.get(makePreviewKey(previewId));
  if (!cached) {
    return JSON.stringify({
      success: false,
      error: "Preview not found or expired.",
    });
  }

  const stored = JSON.parse(cached) as {
    userId: string;
    targets: string[];
    plans: FixPlanEntry[];
  };

  if (
    stored.userId !== user.id ||
    JSON.stringify(stored.targets.sort()) !== JSON.stringify(targets.sort())
  ) {
    return JSON.stringify({
      success: false,
      error: "Confirmation mismatch with stored preview.",
    });
  }

  log("Executing autofix plan …");

  const execOne = async (
    acct: string,
    fx: BinanceOCArgs,
  ): Promise<ExecOutcome> => {
    const dbg = (
      msg: string,
      lvl: "DEBUG" | "INFO" | "WARN" | "ERROR" = "DEBUG",
    ) => relayOrWrap(msg, `[${acct}]`, lvl, push);

    try {
      // 1) PREVIEW the oc
      const rawPrev = await handleBinanceOpenClose(
        user,
        assistantMessageId,
        fx,
        dbg,
      );
      const prev = JSON.parse(rawPrev) as {
        success: boolean;
        previewId?: string;
        summary?: string;
        error?: string;
      };
      if (!prev.success || !prev.previewId) {
        const errMsg = prev.error || prev.summary || "Preview failed.";
        log(`${acct} ${fx.symbol} preview failed: ${errMsg}`, "ERROR");
        return {
          account: acct,
          symbol: fx.symbol,
          positionSide: fx.positionSide!,
          operation: fx.operation,
          qty: fx.qty!,
          leverage: fx.leverage ?? 0,
          ok: false,
          error: errMsg,
        };
      }

      // 2) EXECUTE the oc
      const rawExec = await handleBinanceOpenClose(
        user,
        assistantMessageId,
        { ...fx, confirm: true, previewId: prev.previewId },
        dbg,
      );
      const execResp = JSON.parse(rawExec) as {
        success: boolean;
        orderId?: number;
        summary?: string;
        error?: string;
      };
      if (!execResp.success) {
        const errMsg =
          execResp.error || execResp.summary || "Execution failed.";
        log(`${acct} ${fx.symbol} execution failed: ${errMsg}`, "ERROR");
        return {
          account: acct,
          symbol: fx.symbol,
          positionSide: fx.positionSide!,
          operation: fx.operation,
          qty: fx.qty!,
          leverage: fx.leverage ?? 0,
          ok: false,
          error: errMsg,
        };
      }

      return {
        account: acct,
        symbol: fx.symbol,
        positionSide: fx.positionSide!,
        operation: fx.operation,
        qty: fx.qty!,
        leverage: fx.leverage ?? 0,
        ok: true,
        orderId: execResp.orderId,
      };
    } catch (e) {
      const msg = (e as Error).message;
      log(`${acct} ${fx.symbol} unexpected error: ${msg}`, "ERROR");
      return {
        account: acct,
        symbol: fx.symbol,
        positionSide: fx.positionSide!,
        operation: fx.operation,
        qty: fx.qty!,
        leverage: fx.leverage ?? 0,
        ok: false,
        error: msg,
      };
    }
  };

  const actions = stored.plans.flatMap(({ account, fixes }) =>
    fixes.map((fx) => execOne(account, fx)),
  );
  const outcomes = await Promise.all(actions);
  await redis.del(makePreviewKey(previewId));

  const succeeded = outcomes.filter((o) => o.ok).length;
  const failed = outcomes.length - succeeded;

  return JSON.stringify({
    success: failed === 0,
    confirm: true,
    summary: `Executed ${outcomes.length} action(s) across ${stored.plans.length} account(s): ${succeeded} succeeded, ${failed} failed.`,
    results: outcomes,
    plan: stored.plans,
  });
}
