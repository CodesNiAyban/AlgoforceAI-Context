import prisma from "@/lib/db/prisma";
import {
  getRedis,
  RedisConnectError,
  RedisMissingKeyError,
  RedisTimeoutError,
} from "@/lib/redis/redis";
import {
  ManualOCArgs,
  ManualOCResponse,
  PairEntry,
  RawBalance,
  RawZpnlEntry,
  BinanceOCArgs,
} from "../types";
import { saveTradingOrder } from "../utils/db-fn";
import { buildPosSummary, logWithLevel } from "../utils/tool-utils";
import { OrderMode, OrderStatus, Platform } from "@prisma/client";
import { randomUUID } from "crypto";
import { InputJsonValue } from "@prisma/client/runtime/library";
import { handleBinanceOpenClose } from "./binance-oc-fn";

// all_helpers.ts
import {
  fmtUsd, buildNetPnl,
  numField, setField,
  ceilToStep,
  resolvePairFromSnapshot, isLegacyKey,
  TickerLike
} from "../helpers/all-helpers"

// manual_oc_helpers.ts
import {
  parseReducePct,
  fetchSymbolPrecisions,
  roundToStep,
  quantizeCloseQty,
  computeMinQtyForNotional
} from "../helpers/manual_oc_helpers"

/* ───────── errors ───────── */
class ValidationError extends Error {}
class BinanceError extends Error {}

/* ------------------------------------------------------------------ */
export const manualOpenCloseSpec = {
  type: "function",
  function: {
    name: "manual_open_close",
    description:
      "Manually OPEN, REDUCE (partial close), or CLOSE a pair on BOTH Redis & Binance.\n" +
      "Call once without confirm=true to preview, then again with confirm=true & previewId to execute.\n" +
      "Partial close (mode=REDUCE) uses a percent of the CURRENT live sizes, applied to BOTH legs.\n" +
      "If percent=100%, this routes to a full CLOSE and requires closingCondition.",
    parameters: {
      type: "object",
      properties: {
        account: { type: "string" },
        mode: { type: "string", enum: ["OPEN", "REDUCE", "CLOSE"] },
        pair: { type: "string" },
        closingCondition: {
          type: "string",
          enum: ["TP", "SL", "z-score"],
        },
        previewId: { type: "string" },
        confirm: { type: "boolean", default: false },
        reducePct: { oneOf: [{ type: "number" }, { type: "string" }] },
        reducePctIsPercent: { type: "boolean" },
      },
      required: ["account", "mode", "pair"],
    },
  },
} as const;

/* ------------------------------------------------------------------ */
export async function handleManualOpenClose(
  user: {
    id: string;
    userName: string;
    email: string;
    imageUrl: string;
    firstName?: string;
    lastName?: string;
    role: string;
  },
  assistantMessageId: string,
  args: ManualOCArgs,
  push?: (line: string) => void,
): Promise<string> {
  const userId = user.id;
  const {
    account,
    mode,
    pair,
    closingCondition,
    confirm = false,
    previewId,
  } = args;

  const acctKey = account.trim().toLowerCase();
  const acct = await prisma.account.findFirst({
    where: { OR: [{ redisName: acctKey }, { binanceName: acctKey }] },
  });
  if (!acct)
    throw new ValidationError(
      `Unknown account '${account}' on manual ${mode.toLowerCase()}`,
    );

  // Safe aliases to silence “possibly null” inside closures
  const acctName = acct.redisName;
  const acctBinanceName = acct.binanceName;
  const acctId = acct.id;
  const acctStrategy = acct.strategy;

  if (mode === "CLOSE" && !closingCondition) {
    throw new ValidationError(
      `closingCondition required on manual ${mode.toLowerCase()} on ${acctName}`,
    );
  }

  const redis = await getRedis().catch((e: unknown) => {
    const msg =
      e instanceof RedisTimeoutError || e instanceof RedisConnectError
        ? (e as Error).message
        : "Redis error";
    throw new ValidationError(msg);
  });
  const raw = await redis.get(acctName);
  if (!raw) throw new RedisMissingKeyError(acctName);

  const { entry, loadedKey, normPair, legs, baseSyms } =
    resolvePairFromSnapshot("manual", raw, pair);

  const log = (m: string, lvl: "INFO" | "WARN" | "ERROR" = "INFO") =>
    logWithLevel(
      `<${acctName} manual ${mode.toLowerCase()} ${normPair}> ${m}`,
      lvl,
      push,
    );

  /* ===================== PREVIEW (REDUCE) ===================== */
  if (!confirm && mode === "REDUCE") {
    if ((numField(entry, "positions") ?? 0) !== 1) {
      throw new ValidationError(
        `Pair does not have an open position for partial close on ${acctName}`,
      );
    }

    type ReduceArgs = ManualOCArgs & {
      reducePct?: number | string;
      reducePctIsPercent?: boolean;
    };
    const redArgs = args as ReduceArgs;
    const { frac, label } = parseReducePct(
      redArgs.reducePct,
      redArgs.reducePctIsPercent,
    );

    const newPreviewId = randomUUID();
    await redis.set(
      `preview:${newPreviewId}`,
      JSON.stringify({
        userId,
        account,
        mode,
        pair: normPair,
        reducePct: frac,
      }),
      { EX: 120 },
    );

    const liveQ0Signed = numField(entry, "qty_0") ?? 0;
    const liveQ1Signed = numField(entry, "qty_1") ?? 0;
    const liveQ0 = Math.abs(liveQ0Signed);
    const liveQ1 = Math.abs(liveQ1Signed);

    const targets = [liveQ0 * frac, liveQ1 * frac] as const;

    const precisions = await fetchSymbolPrecisions(legs);

    const q0 = quantizeCloseQty({
      qtyPercentageToBeReducedQty: targets[0],
      stepSize: precisions[legs[0]].stepSize,
      minQty: precisions[legs[0]].minQty,
      liveAbsQty: liveQ0,
    });
    const q1 = quantizeCloseQty({
      qtyPercentageToBeReducedQty: targets[1],
      stepSize: precisions[legs[1]].stepSize,
      minQty: precisions[legs[1]].minQty,
      liveAbsQty: liveQ1,
    });

    const constraints: Array<{
      symbol: string;
      reason: "STEP_OR_MIN_QTY" | "SKIPPED_SMALL";
      detail: string;
    }> = [];
    if (q0.bumped)
      constraints.push({
        symbol: baseSyms[0],
        reason: "STEP_OR_MIN_QTY",
        detail: q0.note ?? "",
      });
    if (q1.bumped)
      constraints.push({
        symbol: baseSyms[1],
        reason: "STEP_OR_MIN_QTY",
        detail: q1.note ?? "",
      });

    const tiny0 = q0.absQty === 0 && targets[0] > 0;
    const tiny1 = q1.absQty === 0 && targets[1] > 0;
    console.log("test1", JSON.stringify(q0));
    console.log("test2", JSON.stringify(q1));
    if (tiny0)
      constraints.push({
        symbol: baseSyms[0],
        reason: "SKIPPED_SMALL",
        detail: "planned 0 due to step/minQty; will skip this leg",
      });
    if (tiny1)
      constraints.push({
        symbol: baseSyms[1],
        reason: "SKIPPED_SMALL",
        detail: "planned 0 due to step/minQty; will skip this leg",
      });

    const willZero =
      (liveQ0 - q0.absQty <= 1e-12 || tiny0) &&
      (liveQ1 - q1.absQty <= 1e-12 || tiny1);

    const summary = [
      `Preview PARTIAL CLOSE ${label}`,
      willZero
        ? "→ This would fully close (will require closingCondition on confirm)"
        : "",
      `q0: live=${liveQ0} target=${targets[0]} planned=${q0.absQty}`,
      `q1: live=${liveQ1} target=${targets[1]} planned=${q1.absQty}`,
    ]
      .filter(Boolean)
      .join(" • ");

    // Compute predicted post-close quantities (rounded to step, never < 0)
    const final0 = roundToStep(
      Math.max(0, liveQ0 - (tiny0 ? 0 : q0.absQty)),
      precisions[legs[0]].stepSize,
    );
    const final1 = roundToStep(
      Math.max(0, liveQ1 - (tiny1 ? 0 : q1.absQty)),
      precisions[legs[1]].stepSize,
    );

    const final0Signed = Math.sign(liveQ0Signed) * final0;
    const final1Signed = Math.sign(liveQ1Signed) * final1;

    // Build calculation payload with optional constraints only if non-empty
    const calculation = {
      percent: frac,
      current: { [baseSyms[0]]: liveQ0Signed, [baseSyms[1]]: liveQ1Signed },
      qtyPercentageToBeReduced: {
        [baseSyms[0]]: targets[0],
        [baseSyms[1]]: targets[1],
      },
      withPrecisionApplied: {
        [baseSyms[0]]: q0.absQty,
        [baseSyms[1]]: q1.absQty,
      },
      newPairQty: {
        [baseSyms[0]]: final0Signed,
        [baseSyms[1]]: final1Signed,
      },
    } as NonNullable<ManualOCResponse["calculation"]>;
    if (constraints.length > 0) {
      calculation.constraints = constraints;
    }

    const preview: ManualOCResponse = {
      success: true,
      account,
      mode,
      pair: normPair,
      changeSymbol1: `${baseSyms[0]} (−${q0.absQty})`,
      changeSymbol2: `${baseSyms[1]} (−${q1.absQty})`,
      price: numField(entry, "pos_size") ?? 0,
      leverage: `${numField(entry, "leverage") ?? 1}x`,
      pnl: "NA",
      confirm: false,
      previewId: newPreviewId,
      summary,
      orders: {},
      // Predicted “after” quantities at preview time
      newPairQty: { [baseSyms[0]]: final0Signed, [baseSyms[1]]: final1Signed },
      calculation,
    };
    return JSON.stringify(preview);
  }

  /* ===================== PREVIEW (OPEN/CLOSE) ===================== */
  if (!confirm && mode !== "REDUCE") {
    const newPreviewId = randomUUID();
    await redis.set(
      `preview:${newPreviewId}`,
      JSON.stringify({ userId, account, mode, pair: normPair }),
      { EX: 120 },
    );

    let qty0 = 0;
    let qty1 = 0;
    let totalUsd = 0;
    let pnlStr = "NA";

    if (mode === "OPEN") {
      const [balRaw, posRaw, zRaw] = await Promise.all([
        redis.get(`${acctName}_balance`),
        redis.get(`${acctName}_pos_size`),
        redis.get(`${acctName}_zpnl`),
      ]);
      if (!balRaw)
        throw new ValidationError(
          `Missing balance data on manual open on ${acctName}`,
        );

      const bal: RawBalance = JSON.parse(balRaw);
      const posTbl: Record<string, number> = posRaw ? JSON.parse(posRaw) : {};
      const zTbl: Record<string, RawZpnlEntry> = zRaw ? JSON.parse(zRaw) : {};

      const totalBal =
        (bal.earn_balance ?? 0) + (bal.spot_balance ?? 0) + (bal.balance ?? 0);
      const avail = bal.avail_balance ?? 0;
      const lev = numField(entry, "leverage") ?? 1;

      let pct = posTbl[normPair];
      if (!(pct > 0)) {
        // What is this?
        const priorPosSize = numField(entry, "pos_size");
        const derived =
          priorPosSize && totalBal > 0
            ? priorPosSize / Math.max(totalBal, 1e-9)
            : undefined;
        pct = Math.min(0.5, Math.max(0.05, derived ?? 0.3333333));
        log(
          `pos_size missing for ${normPair}; using fallback ${(pct * 100).toFixed(1)}% of balance.`,
          "WARN",
        );
      }

      const perLegUsd = (0.9 * totalBal * pct) / 2;
      const minNeeded = 1.02 * 2 * perLegUsd;
      totalUsd = perLegUsd * 2;

      if (avail < minNeeded) {
        pnlStr = `NOT ENOUGH BALANCE on manual open on ${acctName} (will throw on confirm)`;
      }

      const z = zTbl[normPair]?.z_score;
      const dirs: [number, number] =
        typeof z === "number" && z !== 0
          ? z > 0
            ? [-1, 1]
            : [1, -1]
          : numField(entry, "entry_type") === 2
            ? [1, -1]
            : [-1, 1];

      const prices = await Promise.all(
        legs.map(async (s) => {
          const res = await fetch(
            `https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${s}`,
          );
          const data = (await res.json()) as TickerLike;
          return [s, Number(data.lastPrice)] as const;
        }),
      );
      const price = Object.fromEntries(prices) as Record<string, number>;

      // qty0 = ((dirs[0] > 0 ? 1 : -1) * (lev * perLegUsd)) / price[legs[0]];
      // qty1 = ((dirs[1] > 0 ? 1 : -1) * (lev * perLegUsd)) / price[legs[1]];

      const precisions = await fetchSymbolPrecisions(legs);
      const qPrec0 = precisions[legs[0]].quantityPrecision;
      const qPrec1 = precisions[legs[1]].quantityPrecision;

      qty0 = Number(((dirs[0] > 0 ? 1 : -1) * (lev * perLegUsd) / price[legs[0]]).toFixed(qPrec0));
      qty1 = Number(((dirs[1] > 0 ? 1 : -1) * (lev * perLegUsd) / price[legs[1]]).toFixed(qPrec1));
    } else {
      qty0 = numField(entry, "qty_0") ?? 0;
      qty1 = numField(entry, "qty_1") ?? 0;
      totalUsd = numField(entry, "pos_size") ?? 0;
      pnlStr = "NA";
    }

    const summary = [
      mode === "OPEN" ? "Preview OPEN" : "Preview CLOSE",
      normPair,
      `${baseSyms[0]} (${qty0})`,
      `${baseSyms[1]} (${qty1})`,
      `Size ${fmtUsd(totalUsd)}`,
      `Leverage ${numField(entry, "leverage") ?? 1}x`,
      `PnL ${pnlStr}`,
      `previewId=${newPreviewId}`,
    ].join(" • ");

    const preview: ManualOCResponse = {
      success: true,
      account,
      mode,
      pair: normPair,
      changeSymbol1: `${baseSyms[0]} (${qty0})`,
      changeSymbol2: `${baseSyms[1]} (${qty1})`,
      price: totalUsd,
      leverage: `${numField(entry, "leverage") ?? 1}x`,
      pnl: pnlStr,
      confirm: false,
      previewId: newPreviewId,
      summary,
      orders: {},
    };
    return JSON.stringify(preview);
  }

  /* ===================== EXECUTION: require preview ===================== */
  if (!previewId)
    throw new ValidationError(
      `previewId required on manual ${mode.toLowerCase()} on ${acctName}`,
    );
  if (!(await redis.exists(`preview:${previewId}`)))
    throw new ValidationError(
      `PreviewId expired on manual ${mode.toLowerCase()} on ${acctName}`,
    );

  const all: Record<string, PairEntry> = JSON.parse(
    (await redis.get(acctName)) || "{}",
  );
  const positionsState = numField(entry, "positions") ?? 0;

  type LegMeta = {
    legIndex: 0 | 1;
    symbol: string;
    qty: number;
    entryPrice?: number;
    exitPrice?: number;
    side: "BUY" | "SELL";
    positionSide: "LONG" | "SHORT";
    orderId: number;
  };
  const meta: LegMeta[] = [];
  let sizeBeforeClose = 0;
  let pnlUsdRealised = 0;

  /* ===================== EXECUTION (REDUCE) ===================== */
  if (confirm && mode === "REDUCE") {
    try {
      if (positionsState !== 1) {
        throw new ValidationError(
          `Pair does not have an open position for partial close on ${acctName}`,
        );
      }

      // Prefer the request's reducePct, fallback to preview cache if present
      const cached = await redis.get(`preview:${previewId}`).catch(() => null);
      const fracFromPreview: number | undefined = cached
        ? (JSON.parse(cached).reducePct as number | undefined)
        : undefined;

      type ReduceArgs = ManualOCArgs & {
        reducePct?: number | string;
        reducePctIsPercent?: boolean;
      };
      const redArgs = args as ReduceArgs;

      const { frac, label } =
        typeof redArgs.reducePct !== "undefined"
          ? parseReducePct(redArgs.reducePct, redArgs.reducePctIsPercent)
          : {
              frac:
                fracFromPreview ??
                (() => {
                  throw new ValidationError(
                    "reducePct missing (preview cache empty)",
                  );
                })(),
              label: `${((fracFromPreview ?? 0) * 100)
                .toFixed(4)
                .replace(/\.?0+$/, "")}%`,
            };

      const liveQ0Signed = numField(entry, "qty_0") ?? 0;
      const liveQ1Signed = numField(entry, "qty_1") ?? 0;
      const liveQ0 = Math.abs(liveQ0Signed);
      const liveQ1 = Math.abs(liveQ1Signed);

      const targets = [liveQ0 * frac, liveQ1 * frac] as const;

      // Prices + precision (execution may need MIN_NOTIONAL bump)
      const pricesArr = await Promise.all(
        legs.map(async (s) => {
          const r = await fetch(
            `https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${s}`,
          );
          const d = (await r.json()) as TickerLike;
          return [s, Number(d.lastPrice)] as const;
        }),
      );
      const price: Record<string, number> = Object.fromEntries(pricesArr);
      const precisions = await fetchSymbolPrecisions(legs);

      const q0 = quantizeCloseQty({
        qtyPercentageToBeReducedQty: targets[0],
        stepSize: precisions[legs[0]].stepSize,
        minQty: precisions[legs[0]].minQty,
        liveAbsQty: liveQ0,
      });
      const q1 = quantizeCloseQty({
        qtyPercentageToBeReducedQty: targets[1],
        stepSize: precisions[legs[1]].stepSize,
        minQty: precisions[legs[1]].minQty,
        liveAbsQty: liveQ1,
      });

      const tiny0 = q0.absQty === 0 && targets[0] > 0;
      const tiny1 = q1.absQty === 0 && targets[1] > 0;

      type OCExec = {
        success: boolean;
        orderId?: number;
        executedQty?: number;
        avgPrice?: number;
        summary?: string;
        error?: string;
      };

      // Live partial close: if exchange rejects for MIN_NOTIONAL, bump upward (up to live) and retry
      async function tryCloseWithAutoBump(params: {
        sym: string;
        liveSigned: number;
        withPrecisionApplied: number;
      }): Promise<{
        orderId: number;
        executedQty: number;
        avgPrice: number;
        bumpedFrom?: number;
        bumpedTo?: number;
      } | null> {
        const { sym, liveSigned, withPrecisionApplied } = params;
        const step = precisions[sym].stepSize;
        const minNotional = precisions[sym].minNotional;
        const px = price[sym];
        const liveAbs = Math.abs(liveSigned);

        const qtyAbs = withPrecisionApplied;
        if (qtyAbs <= 0) return null;

        const positionSide = liveSigned > 0 ? "LONG" : "SHORT";
        let ocRaw = await handleBinanceOpenClose(
          user,
          assistantMessageId,
          {
            operation: "close",
            account: acctName,
            symbol: sym,
            positionSide,
            orderType: "MARKET",
            qty: qtyAbs,
            confirm: true,
          },
          push,
        );
        let oc = JSON.parse(ocRaw) as OCExec;

        if (oc.success) {
          return {
            orderId: oc.orderId!,
            executedQty: oc.executedQty ?? qtyAbs,
            avgPrice: oc.avgPrice ?? px,
          };
        }

        // If rejected, compute minimal qty to satisfy MIN_NOTIONAL (if available), else bump by 1 step.
        const minQtyForNotional = computeMinQtyForNotional(
          minNotional,
          px,
          step,
        );
        const qtyPercentageToBeReduced = Math.max(qtyAbs, minQtyForNotional);
        let bumpedTo = Math.min(
          liveAbs,
          ceilToStep(qtyPercentageToBeReduced, step),
        );
        const bumpedFrom = qtyAbs;

        // Retry with bumped qty
        ocRaw = await handleBinanceOpenClose(
          user,
          assistantMessageId,
          {
            operation: "close",
            account: acctName,
            symbol: sym,
            positionSide,
            orderType: "MARKET",
            qty: bumpedTo,
            confirm: true,
          },
          push,
        );
        oc = JSON.parse(ocRaw) as OCExec;

        // console.log(`[TEST][REDUCE] oc.executedQty ?? qtyAbs = ${oc.executedQty ?? qtyAbs}`)
        if (oc.success) {
          return {
            orderId: oc.orderId!,
            executedQty: oc.executedQty ?? bumpedTo,
            avgPrice: oc.avgPrice ?? px,
            bumpedFrom,
            bumpedTo,
          };
        }

        // Final fallback: increment a few steps up to liveAbs
        for (let i = 0; i < 8; i++) {
          bumpedTo = Math.min(
            liveAbs,
            ceilToStep((bumpedTo || qtyAbs) + step, step),
          );
          ocRaw = await handleBinanceOpenClose(
            user,
            assistantMessageId,
            {
              operation: "close",
              account: acctName,
              symbol: sym,
              positionSide,
              orderType: "MARKET",
              qty: bumpedTo,
              confirm: true,
            },
            push,
          );
          oc = JSON.parse(ocRaw) as OCExec;
          if (oc.success) {
            return {
              orderId: oc.orderId!,
              executedQty: oc.executedQty ?? bumpedTo,
              avgPrice: oc.avgPrice ?? px,
              bumpedFrom,
              bumpedTo,
            };
          }
          if (bumpedTo >= liveAbs) break;
        }

        throw new BinanceError(
          "Exchange rejected close qty after auto-bump attempts",
        );
      }

      const constraints: Array<{
        symbol: string;
        reason: "STEP_OR_MIN_QTY" | "SKIPPED_SMALL" | "AUTO_BUMPED";
        detail: string;
      }> = [];

      // Try leg 0 (skip if tiny)
      if (!tiny0 && q0.absQty > 0) {
        const res = await tryCloseWithAutoBump({
          sym: legs[0],
          liveSigned: liveQ0Signed,
          withPrecisionApplied: q0.absQty,
        });
        if (res) {
          const executed = res.executedQty;
          const avgPx = res.avgPrice;
          const entryPx = numField(entry, "entry_price_0");
          const closedSigned = (liveQ0Signed > 0 ? 1 : -1) * executed;
          if (entryPx !== undefined)
            pnlUsdRealised += (avgPx - entryPx) * closedSigned;

          if (res.bumpedFrom && res.bumpedTo && res.bumpedTo > res.bumpedFrom) {
            constraints.push({
              symbol: baseSyms[0],
              reason: "AUTO_BUMPED",
              detail: `auto-bumped ${res.bumpedFrom} → ${res.bumpedTo} to satisfy exchange`,
            });
          }

          // setField(
          //   entry,
          //   `qty_0`,
          //   Math.sign(liveQ0Signed) *
          //     Math.max(0, Math.abs(liveQ0Signed) - executed),
          // );
          const step0 = precisions[legs[0]].stepSize;
          const after0Abs = roundToStep(
            Math.max(0, Math.abs(liveQ0Signed) - executed),
            step0,
          );
          setField(entry, `qty_0`, Math.sign(liveQ0Signed) * after0Abs);
          setField(entry, `exit_order_0`, String(res.orderId));
          setField(entry, `exit_price_0`, Number(avgPx));
        }
      } else if (tiny0) {
        constraints.push({
          symbol: baseSyms[0],
          reason: "SKIPPED_SMALL",
          detail: "skipped due to step rounding to 0",
        });
      }

      // Try leg 1 (skip if tiny)
      if (!tiny1 && q1.absQty > 0) {
        const res = await tryCloseWithAutoBump({
          sym: legs[1],
          liveSigned: liveQ1Signed,
          withPrecisionApplied: q1.absQty,
        });

        if (res) {
          const executed = res.executedQty;
          const avgPx = res.avgPrice;
          const entryPx = numField(entry, "entry_price_1");
          const closedSigned = (liveQ1Signed > 0 ? 1 : -1) * executed;
          if (entryPx !== undefined)
            pnlUsdRealised += (avgPx - entryPx) * closedSigned;

          if (res.bumpedFrom && res.bumpedTo && res.bumpedTo > res.bumpedFrom) {
            constraints.push({
              symbol: baseSyms[1],
              reason: "AUTO_BUMPED",
              detail: `auto-bumped ${res.bumpedFrom} → ${res.bumpedTo} to satisfy exchange`,
            });
          }

          // setField(
          //   entry,
          //   `qty_1`,
          //   Math.sign(liveQ1Signed) *
          //     Math.max(0, Math.abs(liveQ1Signed) - executed),
          // );
          const step1 = precisions[legs[1]].stepSize;
          const after1Abs = roundToStep(
            Math.max(0, Math.abs(liveQ1Signed) - executed),
            step1,
          );
          setField(entry, `qty_1`, Math.sign(liveQ1Signed) * after1Abs);
          setField(entry, `exit_order_1`, String(res.orderId));
          setField(entry, `exit_price_1`, Number(avgPx));
        }
      } else if (tiny1) {
        constraints.push({
          symbol: baseSyms[1],
          reason: "SKIPPED_SMALL",
          detail: "skipped due to step rounding to 0",
        });
      }

      // After both legs, compute new size using actual executed fractions
      const oldPosSize = numField(entry, "pos_size") ?? 0;
      const afterQ0 = Math.abs(numField(entry, "qty_0") ?? 0);
      const afterQ1 = Math.abs(numField(entry, "qty_1") ?? 0);

      const frac0 = liveQ0 > 0 ? (liveQ0 - afterQ0) / liveQ0 : 0;
      const frac1 = liveQ1 > 0 ? (liveQ1 - afterQ1) / liveQ1 : 0;
      const closedFrac = Math.max(0, Math.min(1, Math.min(frac0, frac1))); // conservative for pair
      const newPosSize = oldPosSize * (1 - closedFrac);

      Object.assign(entry as Record<string, unknown>, {
        positions: 1,
        pos_size: newPosSize,
        dollar_pnl: (numField(entry, "dollar_pnl") ?? 0) + pnlUsdRealised,
        pair: normPair,
      });

      (entry as Record<string, unknown>).pair = normPair;
      const canonicalExists = Object.prototype.hasOwnProperty.call(
        all,
        normPair,
      );
      all[loadedKey] = entry;
      if (canonicalExists && loadedKey !== normPair) all[normPair] = entry;
      await redis.set(acctName, JSON.stringify(all));
      await redis.del(`preview:${previewId}`);

      const q0After = numField(entry, "qty_0") ?? 0;
      const q1After = numField(entry, "qty_1") ?? 0;

      const posSummary = buildPosSummary(
        q0After,
        baseSyms[0],
        q1After,
        baseSyms[1],
        newPosSize,
        numField(entry, "leverage") ?? 1,
      );

      await saveTradingOrder({
        userName: user.userName,
        userEmail: user.email,
        imageUrl: user.imageUrl,
        userId: user.id,
        accountId: acctId,
        accountName: acctBinanceName,
        platform: Platform.Binance_Redis,
        strategy: acctStrategy,
        symbols: baseSyms,
        mode: OrderMode.REDUCE,
        status: OrderStatus.Success,
        messageId: assistantMessageId,
        orderId: "",
        pairName: normPair,
        posSummary,
        netPnl: buildNetPnl(pnlUsdRealised, oldPosSize),
        meta: {
          kind: "partial-close",
          percent: label,
          precision: precisions,
          prices: { [legs[0]]: price[legs[0]], [legs[1]]: price[legs[1]] },
          before: {
            qty0: liveQ0Signed,
            qty1: liveQ1Signed,
            pos_size: oldPosSize,
          },
          planned: { closeQty0: q0.absQty, closeQty1: q1.absQty },
          after: { qty0: q0After, qty1: q1After, pos_size: newPosSize },
          realizedPnlDelta: pnlUsdRealised,
          constraints,
          user,
        } as InputJsonValue,
      });

      const summary = [
        `PARTIAL CLOSE ${label}`,
        `pair ${normPair}`,
        `Remaining Qty {${baseSyms[0]}:${Math.abs(q0After)}, ${baseSyms[1]}:${Math.abs(q1After)}}`,
        `Remaining Size ${fmtUsd(newPosSize)}`,
        `Leverage ${numField(entry, "leverage") ?? 1}x`,
        `calc: live={${baseSyms[0]}:${liveQ0}, ${baseSyms[1]}:${liveQ1}} target={${baseSyms[0]}:${targets[0]}, ${baseSyms[1]}:${targets[1]}} planned={${baseSyms[0]}:${q0.absQty}, ${baseSyms[1]}:${q1.absQty}}`,
      ].join(" • ");
      log(summary);

      

      const result: ManualOCResponse = {
        success: true,
        account,
        mode: "REDUCE",
        pair: normPair,
        changeSymbol1: `${baseSyms[0]} (${q0After})`,
        changeSymbol2: `${baseSyms[1]} (${q1After})`,
        price: newPosSize,
        leverage: `${numField(entry, "leverage") ?? 1}x`,
        pnl: buildNetPnl(pnlUsdRealised, oldPosSize),
        executedQty: 2,
        confirm: true,
        orders: {},
        summary,
        newPairQty: {
          [baseSyms[0]]: q0After,
          [baseSyms[1]]: q1After,
        },
        // Only include constraints if non-empty
        calculation: (() => {
          const calc = {
            percent: frac,
            current: {
              [baseSyms[0]]: liveQ0Signed,
              [baseSyms[1]]: liveQ1Signed,
            },
            qtyPercentageToBeReduced: {
              [baseSyms[0]]: targets[0],
              [baseSyms[1]]: targets[1],
            },
            withPrecisionApplied: {
              [baseSyms[0]]: q0.absQty,
              [baseSyms[1]]: q1.absQty,
            },
            newPairQty: {
              [baseSyms[0]]: q0After,
              [baseSyms[1]]: q1After,
            },
          } as NonNullable<ManualOCResponse["calculation"]>;
          if (constraints.length > 0) {
            calc.constraints = constraints;
          }
          return calc;
        })(),
      };
      return JSON.stringify(result);
    } catch (err) {
      const msg = (err as Error).message ?? "Unknown error";
      try {
        await saveTradingOrder({
          userName: user.userName,
          userEmail: user.email,
          imageUrl: user.imageUrl,
          userId: user.id,
          accountId: acctId,
          accountName: acctBinanceName,
          platform: Platform.Binance_Redis,
          strategy: acctStrategy,
          symbols: baseSyms,
          mode: OrderMode.REDUCE,
          status: OrderStatus.Failed,
          messageId: assistantMessageId,
          orderId: "",
          pairName: normPair,
          posSummary: "NA",
          netPnl: "NA",
          meta: {
            error: msg,
            stage: "REDUCE",
            redisData: entry,
            user,
          } as InputJsonValue,
        });
      } catch {
        // ignore logging error
      }
      throw err instanceof ValidationError ? err : new BinanceError(msg);
    }
  }

  /* ===================== EXECUTION (OPEN/CLOSE) ===================== */
  try {
    if (mode === "OPEN") {
      if (positionsState === 1) {
        throw new ValidationError(
          `Pair already has an open position on manual open on ${acctName}`,
        );
      }

      const [balRaw, posRaw, zRaw] = await Promise.all([
        redis.get(`${acctName}_balance`),
        redis.get(`${acctName}_pos_size`),
        redis.get(`${acctName}_zpnl`),
      ]);
      if (!balRaw)
        throw new ValidationError(
          `Missing balance data on manual open on ${acctName}`,
        );

      const bal: RawBalance = JSON.parse(balRaw);
      const posTbl: Record<string, number> = posRaw ? JSON.parse(posRaw) : {};
      const zTbl: Record<string, RawZpnlEntry> = zRaw ? JSON.parse(zRaw) : {};

      const totalBal =
        (bal.earn_balance ?? 0) + (bal.spot_balance ?? 0) + (bal.balance ?? 0);
      const avail = bal.avail_balance ?? 0;
      const lev = numField(entry, "leverage") ?? 1;

      let pct = posTbl[normPair];
      if (!(pct > 0)) {
        const priorPosSize = numField(entry, "pos_size");
        const derived =
          priorPosSize && totalBal > 0
            ? priorPosSize / Math.max(totalBal, 1e-9)
            : undefined;
        pct = Math.min(0.5, Math.max(0.05, derived ?? 0.3333333));
        log(
          `pos_size missing for ${normPair}; using fallback ${(pct * 100).toFixed(1)}% of balance.`,
          "WARN",
        );
      }

      const perLegUsd = (0.9 * totalBal * pct) / 2;
      const minNeeded = 1.02 * 2 * perLegUsd;
      if (avail < minNeeded)
        throw new ValidationError(
          `There is not enough balance to open position on ${acctName}`,
        );

      const z = zTbl[normPair]?.z_score;
      const dirs: [number, number] =
        typeof z === "number" && z !== 0
          ? z > 0
            ? [-1, 1]
            : [1, -1]
          : numField(entry, "entry_type") === 2
            ? [1, -1]
            : [-1, 1];

      const prices = await Promise.all(
        legs.map(async (s) => {
          const res = await fetch(
            `https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${s}`,
          );
          const data = (await res.json()) as TickerLike;
          return [s, Number(data.lastPrice)] as const;
        }),
      );
      const price = Object.fromEntries(prices) as Record<string, number>;

      for (let i = 0; i < 2; i++) {
        const sym = legs[i];
        const qtyUnsigned = (lev * perLegUsd) / price[sym];
        const sign = dirs[i] > 0 ? 1 : -1;
        const positionSide = sign > 0 ? "LONG" : "SHORT";
        const qtyAbs = Math.abs(qtyUnsigned);

        const ocArgs: BinanceOCArgs = {
          operation: "open",
          account: acctName,
          symbol: sym,
          positionSide: positionSide as "LONG" | "SHORT",
          leverage: lev,
          orderType: "MARKET",
          qty: qtyAbs,
          confirm: true,
        };

        const ocRaw = await handleBinanceOpenClose(
          user,
          assistantMessageId,
          ocArgs,
          push,
        );
        const oc = JSON.parse(ocRaw) as {
          success: boolean;
          orderId?: number;
          executedQty?: number;
          avgPrice?: number;
          summary?: string;
          error?: string;
        };
        if (!oc.success)
          throw new BinanceError(oc.error || oc.summary || "binance oc failed");

        // console.log(`[TEST][OPEN/CLOSE] oc.executedQty ?? qtyAbs = ${oc.executedQty ?? qtyAbs}`)
        const filledQtySigned = (oc.executedQty ?? qtyAbs) * sign;
        const avgPx = oc.avgPrice ?? price[sym];

        meta.push({
          legIndex: i as 0 | 1,
          symbol: sym,
          qty: filledQtySigned,
          entryPrice: avgPx,
          side: filledQtySigned > 0 ? "BUY" : "SELL",
          positionSide: positionSide as "LONG" | "SHORT",
          orderId: oc.orderId!,
        });

        setField(entry, `qty_${i}`, filledQtySigned);
        setField(entry, `entry_order_${i}`, String(oc.orderId));
        setField(entry, `entry_price_${i}`, Number(avgPx));
        setField(entry, `exit_order_${i}`, 0);
        setField(entry, `exit_price_${i}`, 0);
      }

      Object.assign(entry as Record<string, unknown>, {
        positions: 1,
        entry_dt: new Date().toISOString(),
        pos_size: (numField(entry, "pos_size") ?? 0) + perLegUsd * 2,
        entry_type: (z ?? 0) > 0 ? 1 : 2,
        pair: normPair,
        dollar_pnl: 0,
      });
    } else {
      // CLOSE
      if (positionsState !== 1)
        throw new ValidationError(
          `Pair does not have an open position on manual close on ${acctName}`,
        );

      sizeBeforeClose = numField(entry, "pos_size") ?? 0;

      for (let i = 0; i < 2; i++) {
        const qtyStored = numField(entry, `qty_${i}`) ?? 0;
        if (Math.abs(qtyStored) < 1e-12) continue;

        const sym = legs[i];
        const posSide = qtyStored > 0 ? "LONG" : "SHORT";
        const qtyAbs = Math.abs(qtyStored);

        const ocArgs: BinanceOCArgs = {
          operation: "close",
          account: acctName,
          symbol: sym,
          positionSide: posSide as "LONG" | "SHORT",
          orderType: "MARKET",
          qty: qtyAbs,
          confirm: true,
        };

        const ocRaw = await handleBinanceOpenClose(
          user,
          assistantMessageId,
          ocArgs,
          push,
        );
        const oc = JSON.parse(ocRaw) as {
          success: boolean;
          orderId?: number;
          executedQty?: number;
          avgPrice?: number;
          summary?: string;
          error?: string;
        };

        if (!oc.success)
          throw new BinanceError(oc.error || oc.summary || "binance oc failed");

        const avgPx = oc.avgPrice ?? 0;
        const entryPx = numField(entry, `entry_price_${i}`);
        if (entryPx !== undefined) {
          pnlUsdRealised += (avgPx - entryPx) * qtyStored;
        }

        setField(entry, `exit_order_${i}`, String(oc.orderId));
        setField(entry, `exit_price_${i}`, Number(avgPx));
      }

      // const newPos =
      //   closingCondition === "TP" || closingCondition === "SL" ? 2 : 0;

      Object.assign(entry as Record<string, unknown>, {
        // positions: newPos,
        positions: 0,
        entry_dt: null,
        pos_size: 0,
        entry_price_0: 0,
        entry_price_1: 0,
        entry_order_0: null,
        entry_order_1: null,
        qty_0: 0,
        qty_1: 0,
        exit_price_0: 0,
        exit_price_1: 0,
        exit_order_0: 0,
        exit_order_1: 0,
        exit_dt: null,
        pair: normPair,
        dollar_pnl: pnlUsdRealised,
      });
    }
  } catch (err) {
    const msg = (err as Error).message ?? "Unknown error";
    try {
      await saveTradingOrder({
        userName: user.userName,
        userEmail: user.email,
        imageUrl: user.imageUrl,
        userId: user.id,
        accountId: acctId,
        accountName: acctBinanceName,
        platform: Platform.Binance_Redis,
        strategy: acctStrategy,
        symbols: baseSyms,
        mode:
          mode === "OPEN"
            ? OrderMode.OPEN
            : mode === "REDUCE"
              ? OrderMode.REDUCE
              : OrderMode.CLOSE,
        status: OrderStatus.Failed,
        messageId: assistantMessageId,
        orderId: meta.map((m) => m.orderId).join("-"),
        pairName: normPair,
        posSummary: "NA",
        netPnl: "NA",
        meta: { error: msg, meta, redisData: entry, user } as InputJsonValue,
      });
    } catch {
      // ignore logging error
    }
    throw err instanceof ValidationError ? err : new BinanceError(msg);
  }

  /* -------------- write-back policy (legacy-safe) -------------- */
  (entry as Record<string, unknown>).pair = normPair;

  const legacyLoaded = isLegacyKey(loadedKey);
  const canonicalExists = Object.prototype.hasOwnProperty.call(all, normPair);

  all[loadedKey] = entry; // update original key the user targeted
  if (canonicalExists && loadedKey !== normPair) {
    all[normPair] = entry; // mirror only if canonical already exists
  }

  await redis.set(acctName, JSON.stringify(all));
  await redis.del(`preview:${previewId}`);

  // Summary & TradingOrder
  const q0 = numField(entry, "qty_0") ?? 0;
  const q1 = numField(entry, "qty_1") ?? 0;
  const sizeForSummary =
    mode === "OPEN"
      ? (numField(entry, "pos_size") ?? 0)
      : (numField(entry, "pos_size") ?? 0) || 0;

  const finalPnl =
    mode === "OPEN"
      ? "NA"
      : buildNetPnl(numField(entry, "dollar_pnl"), sizeBeforeClose);

  const posSummary = buildPosSummary(
    q0,
    baseSyms[0],
    q1,
    baseSyms[1],
    sizeForSummary,
    numField(entry, "leverage") ?? 1,
  );

  await saveTradingOrder({
    userName: user.userName,
    userEmail: user.email,
    imageUrl: user.imageUrl,
    userId: user.id,
    accountId: acctId,
    accountName: acctBinanceName,
    platform: Platform.Binance_Redis,
    strategy: acctStrategy,
    symbols: baseSyms,
    mode:
      mode === "OPEN"
        ? OrderMode.OPEN
        : mode === "REDUCE"
          ? OrderMode.REDUCE
          : OrderMode.CLOSE,
    status: OrderStatus.Success,
    messageId: assistantMessageId,
    orderId: meta.map((m) => m.orderId).join("-"),
    pairName: normPair,
    posSummary,
    netPnl: finalPnl,
    meta: { pairData: meta, redisData: entry, user } as InputJsonValue,
  });

  const summary = [
    mode === "OPEN"
      ? "Position OPENED"
      : mode === "REDUCE"
        ? "Position PARTIALLY CLOSED"
        : "Position CLOSED",
    `pair ${normPair}`,
    `${baseSyms[0]} (${q0})`,
    `${baseSyms[1]} (${q1})`,
    `Size ${fmtUsd(sizeForSummary)}`,
    `PnL ${finalPnl}`,
    `Leverage ${numField(entry, "leverage") ?? 1}x`,
    legacyLoaded
      ? `(wrote back to ${loadedKey}, ${canonicalExists ? "mirrored canonical" : "no canonical mirror"})`
      : `(canonical write ${loadedKey})`,
  ].join(" • ");
  log(summary);

  const result: ManualOCResponse = {
    success: true,
    account,
    mode,
    pair: normPair,
    changeSymbol1: `${baseSyms[0]} (${q0})`,
    changeSymbol2: `${baseSyms[1]} (${q1})`,
    price: sizeForSummary,
    leverage: `${numField(entry, "leverage") ?? 1}x`,
    pnl: finalPnl,
    executedQty: meta.length,
    confirm: true,
    orders: Object.fromEntries(
      meta.map((m) => [m.symbol.replace(/USDT$/, ""), m.orderId]),
    ),
    summary,
    newPairQty: { [baseSyms[0]]: q0, [baseSyms[1]]: q1 },
  };
  return JSON.stringify(result);
}