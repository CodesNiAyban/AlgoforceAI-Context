/**********************************************************************
 * redis_open_close_fn.ts – Redis-only OPEN / REDUCE / CLOSE (no live orders)
 * Mirrors manual_open_close sizing / percent parsing / precision rules
 *********************************************************************/

import prisma from "@/lib/db/prisma";
import {
  getRedis,
  RedisConnectError,
  RedisMissingKeyError,
  RedisTimeoutError,
} from "@/lib/redis/redis";
import { OrderMode, OrderStatus, Platform } from "@prisma/client";
import { InputJsonValue } from "@prisma/client/runtime/library";
import { randomUUID } from "crypto";
import type { ChatCompletionTool } from "openai/resources";
import {
  FuturesExchangeInfo,
  PairEntry,
  RawBalance,
  RawZpnlEntry,
  RedisOCArgs,
} from "../types";
import { BinanceFuturesClient } from "../utils/binance-fn";
import { saveTradingOrder } from "../utils/db-fn";
import { buildPosSummary, logWithLevel } from "../utils/tool-utils";

// helpers
import {
  fmtUsd, buildNetPnl,
  numField, setField,
  resolvePairFromSnapshot, isLegacyKey,
  TickerLike
} from "../helpers/all-helpers"

import {
  parseReducePct,
  extractQtyParams,
  quantizeCloseQty,
  RedisOCResponseExt
} from "../helpers/redis_oc_helpers"

/* ───────── errors ───────── */
class ValidationError extends Error {}
class RedisError extends Error {}

/* ───────── OpenAI tool spec ───────── */
export const redisOpenCloseSpec: ChatCompletionTool = {
  type: "function",
  function: {
    name: "redis_open_close",
    description:
      "OPEN, REDUCE (partial close), or CLOSE a pair in Redis (never sends a live order).\n" +
      "Call once without confirm=true to preview, then again with confirm=true & previewId to execute.\n" +
      "Partial close (mode=REDUCE) uses a percent of the CURRENT live sizes, applied to BOTH legs; legs that round to 0 are skipped.",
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

        // REDUCE-only:
        reducePct: { oneOf: [{ type: "number" }, { type: "string" }] },
        reducePctIsPercent: { type: "boolean" },
      },
      required: ["account", "mode", "pair"],
    },
  },
};

/* ───────── main handler ───────── */
export async function handleRedisOpenClose(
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
  args: RedisOCArgs,
  push?: (m: string) => void,
): Promise<string> {
  const userId = user.id;
  const {
    account,
    mode,
    pair,
    closingCondition,
    confirm = false,
    previewId,
    reducePct,
    reducePctIsPercent,
  } = args as RedisOCArgs & {
    reducePct?: number | string;
    reducePctIsPercent?: boolean;
  };

  /* ───── locate account ───── */
  const acctKey = account.trim().toLowerCase();
  const acct = await prisma.account.findFirst({
    where: { OR: [{ redisName: acctKey }, { binanceName: acctKey }] },
  });
  if (!acct)
    throw new ValidationError(
      `Unknown account '${account}' on redis-only ${mode.toLowerCase()}`,
    );

  const acctName = acct.redisName;
  const acctBinanceName = acct.binanceName;
  const acctId = acct.id;
  const acctStrategy = acct.strategy;

  if (mode === "CLOSE" && !closingCondition)
    throw new ValidationError(
      `closingCondition required on redis-only ${mode.toLowerCase()} on ${acctName}`,
    );

  /* ───── Redis snapshot ───── */
  const redis = await getRedis().catch((e: unknown) => {
    const msg =
      e instanceof RedisTimeoutError || e instanceof RedisConnectError
        ? (e as Error).message
        : "Redis error";
    throw new ValidationError(msg);
  });
  const raw = await redis.get(acctName);
  if (!raw) throw new RedisMissingKeyError(acctName);

  // Resolve pair
  const { entry, loadedKey, normPair, legs, baseSyms } =
    resolvePairFromSnapshot("Redis", raw, pair);

  const log = (m: string, lvl: "INFO" | "WARN" | "ERROR" = "INFO") =>
    logWithLevel(
      `<${acctName} redis-only ${mode.toLowerCase()} ${normPair}> ${m}`,
      lvl,
      push,
    );

  /* Binance client is read-only here (prices + exchangeInfo for precision) */
  const binance = new BinanceFuturesClient({
    apiKey: process.env[acct.keyName] ?? "",
    apiSecret: process.env[acct.secretName] ?? "",
  });

  /* ================================================================
   * PREVIEW
   * ============================================================== */
  if (!confirm) {
    const newPreviewId = randomUUID();

    if (mode === "REDUCE") {
      if ((numField(entry, "positions") ?? 0) !== 1) {
        throw new ValidationError(
          `Pair does not have an open position for partial close on ${acctName}`,
        );
      }

      const { frac, label } = parseReducePct(reducePct, reducePctIsPercent);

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

      // live sizes
      const liveQ0Signed = numField(entry, "qty_0") ?? 0;
      const liveQ1Signed = numField(entry, "qty_1") ?? 0;
      const liveQ0 = Math.abs(liveQ0Signed);
      const liveQ1 = Math.abs(liveQ1Signed);

      // targets
      const targets = [liveQ0 * frac, liveQ1 * frac] as const;

      // precision only (no price nor MIN_NOTIONAL checks in Redis preview)
      const exchInfo = (await binance.getExchangeInfo()) as FuturesExchangeInfo;
      const p0 = extractQtyParams(exchInfo, legs[0]);
      const p1 = extractQtyParams(exchInfo, legs[1]);

      // quantize
      const q0 = quantizeCloseQty({
        targetAbsQty: targets[0],
        stepSize: p0.stepSize,
        minQty: p0.minQty,
        liveAbsQty: liveQ0,
      });
      const q1 = quantizeCloseQty({
        targetAbsQty: targets[1],
        stepSize: p1.stepSize,
        minQty: p1.minQty,
        liveAbsQty: liveQ1,
      });

      // constraints (no MIN_NOTIONAL_INFO; keep preview clean & non-redundant)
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
        `q0: live=${liveQ0} target=${targets[0]} planned=${q0.absQty}${
          tiny0 ? " (skipped)" : ""
        }`,
        `q1: live=${liveQ1} target=${targets[1]} planned=${q1.absQty}${
          tiny1 ? " (skipped)" : ""
        }`,
      ]
        .filter(Boolean)
        .join(" • ");

      const preview: RedisOCResponseExt & { calc: unknown } = {
        success: true,
        account,
        mode,
        pair: normPair,
        symbol1: `${baseSyms[0]} (−${q0.absQty}${tiny0 ? " skipped" : ""})`,
        symbol2: `${baseSyms[1]} (−${q1.absQty}${tiny1 ? " skipped" : ""})`,
        price: numField(entry, "pos_size") ?? 0,
        leverage: `${numField(entry, "leverage") ?? 1}x`,
        pnl: "NA",
        closingCondition,
        confirm: false,
        previewId: newPreviewId,
        summary,
        calc: {
          percent: frac,
          live: { [baseSyms[0]]: liveQ0, [baseSyms[1]]: liveQ1 },
          targetAbs: { [baseSyms[0]]: targets[0], [baseSyms[1]]: targets[1] },
          plannedAbs: { [baseSyms[0]]: q0.absQty, [baseSyms[1]]: q1.absQty },
          rounding: "round-then-ceil",
          constraints,
        },
      };
      return JSON.stringify(preview);
    }

    // ========= OPEN/CLOSE preview (existing) =========
    await redis.set(
      `preview:${newPreviewId}`,
      JSON.stringify({ userId, account, mode, pair: normPair }),
      { EX: 120 },
    );

    let qty0 = 0;
    let qty1 = 0;
    let totalUsd = 0;
    let pnlUsd: number | undefined;
    let pnlStr = "NA";

    if (mode === "OPEN") {
      const [balRaw, posRaw, zRaw] = await Promise.all([
        redis.get(`${acctName}_balance`),
        redis.get(`${acctName}_pos_size`),
        redis.get(`${acctName}_zpnl`),
      ]);

      if (!balRaw)
        throw new ValidationError(
          `Missing balance data on redis-only open on ${acctName}`,
        );

      const bal: RawBalance = JSON.parse(balRaw);
      const posTbl: Record<string, number> = posRaw ? JSON.parse(posRaw) : {};
      const zTbl: Record<string, RawZpnlEntry> = zRaw ? JSON.parse(zRaw) : {};

      const totalBal =
        (bal.earn_balance ?? 0) + (bal.spot_balance ?? 0) + (bal.balance ?? 0);
      const avail = bal.avail_balance ?? 0;

      const lev = numField(entry, "leverage") ?? 1;

      // pct sizing with fallback if pos_size missing
      let pct = posTbl[normPair];
      if (!(pct > 0)) {
        const priorPosSize = numField(entry, "pos_size");
        const derived =
          priorPosSize && totalBal > 0
            ? priorPosSize / Math.max(totalBal, 1e-9)
            : undefined;
        // default 33.33%, clamp [5%,50%]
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
        pnlStr = `NOT ENOUGH BALANCE on redis-only open on ${acctName} (will throw on confirm)`;
      }

      // Direction from z-score, fallback to entry_type
      const z = zTbl[normPair]?.z_score;
      let dirs: [number, number];
      if (typeof z === "number" && z !== 0) {
        dirs = z > 0 ? [-1, 1] : [1, -1];
      } else {
        const et = numField(entry, "entry_type");
        dirs = et === 2 ? [1, -1] : [-1, 1];
        log(
          `z-score missing/zero for ${normPair}; falling back to entry_type=${et ?? "1"}.`,
          "WARN",
        );
      }

      // quantityPrecision like before
      const exchInfo = (await binance.getExchangeInfo()) as FuturesExchangeInfo;
      const qPrec: Record<string, number> = {};
      for (const leg of legs) {
        const s = exchInfo.symbols.find((x) => x.symbol === leg);
        qPrec[leg] = s?.quantityPrecision ?? 3;
      }

      // last prices
      const tickers = await Promise.all(
        legs.map((s) => binance.get24hrTicker(s) as Promise<TickerLike>),
      );
      const price: Record<string, number> = Object.fromEntries(
        tickers.map((t) => [t.symbol, Number(t.lastPrice)]),
      ) as Record<string, number>;

      for (let i = 0; i < 2; i++) {
        const sym = legs[i];
        const rawQtyUnsigned = (lev * perLegUsd) / price[sym];
        const s = Number(rawQtyUnsigned.toFixed(qPrec[sym]));
        const signed = (dirs[i] > 0 ? 1 : -1) * s;
        if (i === 0) qty0 = signed;
        else qty1 = signed;
      }
    } else {
      // CLOSE preview – simple PnL calc using current prices
      const q0 = numField(entry, "qty_0") ?? 0;
      const q1 = numField(entry, "qty_1") ?? 0;
      qty0 = q0;
      qty1 = q1;
      totalUsd = numField(entry, "pos_size") ?? 0;

      const prices = await Promise.all(
        legs.map((s) => binance.get24hrTicker(s) as Promise<TickerLike>),
      );
      pnlUsd = prices.reduce((acc, t, i) => {
        const qtyStored = i === 0 ? qty0 : qty1;
        const pxKey = `entry_price_${i}`;
        const entryPx = numField(entry, pxKey);
        if (entryPx === undefined) return acc;
        const legPnl = (Number(t.lastPrice) - entryPx) * qtyStored;
        return acc + legPnl;
      }, 0);
      pnlStr = buildNetPnl(pnlUsd, totalUsd);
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

    const preview: RedisOCResponseExt = {
      success: true,
      account,
      mode,
      pair: normPair,
      symbol1: `${baseSyms[0]} (${qty0})`,
      symbol2: `${baseSyms[1]} (${qty1})`,
      price: totalUsd,
      leverage: `${numField(entry, "leverage") ?? 1}x`,
      pnl: pnlStr,
      closingCondition,
      confirm: false,
      previewId: newPreviewId,
      summary,
    };
    return JSON.stringify(preview);
  }

  /* ================================================================
   * CONFIRMED EXECUTION (Redis-only)
   * ============================================================== */
  if (!previewId)
    throw new ValidationError(
      `previewId required on redis-only ${mode.toLowerCase()} on ${acctName}`,
    );
  if (!(await redis.exists(`preview:${previewId}`)))
    throw new ValidationError(
      `PreviewId expired on redis-only ${mode.toLowerCase()} on ${acctName}`,
    );

  // After validation, clear preview key
  await redis.del(`preview:${previewId}`);

  type LegMeta = {
    legIndex: 0 | 1;
    symbol: string;
    qty: number;
    entryPrice?: number;
    exitPrice?: number;
  };
  const meta: LegMeta[] = [];

  let sizeBeforeClose = 0;
  let pnlUsdRealised = 0;

  try {
    if (mode === "OPEN") {
      if ((numField(entry, "positions") ?? 0) === 1) {
        throw new ValidationError(
          `Pair already has an open position on redis-only open on ${acctName}`,
        );
      }

      const [balRaw, posRaw, zRaw, exchInfo] = await Promise.all([
        redis.get(`${acctName}_balance`),
        redis.get(`${acctName}_pos_size`),
        redis.get(`${acctName}_zpnl`),
        binance.getExchangeInfo() as Promise<FuturesExchangeInfo>,
      ]);

      if (!balRaw)
        throw new ValidationError(
          `Missing balance data on redis-only open on ${acctName}`,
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
          `There is not enough balance to open position on redis-only open on ${acctName}`,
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

      const qPrec: Record<string, number> = {};
      for (const leg of legs) {
        const s = (exchInfo as FuturesExchangeInfo).symbols.find(
          (x) => x.symbol === leg,
        );
        qPrec[leg] = s?.quantityPrecision ?? 3;
      }

      const tickers = await Promise.all(
        legs.map((s) => binance.get24hrTicker(s) as Promise<TickerLike>),
      );
      const price: Record<string, number> = Object.fromEntries(
        tickers.map((t) => [t.symbol, Number(t.lastPrice)]),
      ) as Record<string, number>;

      for (let i = 0; i < 2; i++) {
        const sym = legs[i];
        const rawQtyUnsigned = (lev * perLegUsd) / price[sym];
        const s = Number(rawQtyUnsigned.toFixed(qPrec[sym]));
        if (s <= 0)
          throw new ValidationError(
            `Computed qty for ${sym} below precision ${qPrec[sym]} on redis-only open on ${acctName}`,
          );
        const qtySigned = (dirs[i] > 0 ? 1 : -1) * s;

        meta.push({
          legIndex: i as 0 | 1,
          symbol: sym,
          qty: qtySigned,
          entryPrice: price[sym],
        });

        setField(entry, `qty_${i}`, qtySigned);
        setField(entry, `entry_order_${i}`, "RedisOnly");
        setField(entry, `entry_price_${i}`, price[sym]);
        // scrub stale exits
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
    } else if (mode === "REDUCE") {
      if ((numField(entry, "positions") ?? 0) !== 1) {
        throw new ValidationError(
          `Pair does not have an open position for partial close on ${acctName}`,
        );
      }
      const { frac, label } = parseReducePct(reducePct, reducePctIsPercent);

      // live sizes
      const liveQ0Signed = numField(entry, "qty_0") ?? 0;
      const liveQ1Signed = numField(entry, "qty_1") ?? 0;
      const liveQ0 = Math.abs(liveQ0Signed);
      const liveQ1 = Math.abs(liveQ1Signed);

      // targets
      const targets = [liveQ0 * frac, liveQ1 * frac] as const;

      // price + precision (for PnL estimate only)
      const [exchInfo, t0, t1] = await Promise.all([
        binance.getExchangeInfo() as Promise<FuturesExchangeInfo>,
        binance.get24hrTicker(legs[0]) as Promise<TickerLike>,
        binance.get24hrTicker(legs[1]) as Promise<TickerLike>,
      ]);
      const price: Record<string, number> = {
        [legs[0]]: Number(t0.lastPrice),
        [legs[1]]: Number(t1.lastPrice),
      };
      const p0 = extractQtyParams(exchInfo, legs[0]);
      const p1 = extractQtyParams(exchInfo, legs[1]);

      // quantize (no MIN_NOTIONAL bump in Redis-only)
      const q0 = quantizeCloseQty({
        targetAbsQty: targets[0],
        stepSize: p0.stepSize,
        minQty: p0.minQty,
        liveAbsQty: liveQ0,
      });
      const q1 = quantizeCloseQty({
        targetAbsQty: targets[1],
        stepSize: p1.stepSize,
        minQty: p1.minQty,
        liveAbsQty: liveQ1,
      });

      const closeAbs0 = q0.absQty;
      const closeAbs1 = q1.absQty;

      // realized PnL estimate (using last price)
      let pnlUsdRealisedDelta = 0;
      if (closeAbs0 > 0) {
        const closedSigned0 = (liveQ0Signed > 0 ? 1 : -1) * closeAbs0;
        const entryPx0 = numField(entry, "entry_price_0");
        if (entryPx0 !== undefined) {
          pnlUsdRealisedDelta += (price[legs[0]] - entryPx0) * closedSigned0;
        }
        setField(
          entry,
          "qty_0",
          Math.sign(liveQ0Signed) *
            Math.max(0, Math.abs(liveQ0Signed) - closeAbs0),
        );
        setField(entry, "exit_order_0", "RedisOnly");
        setField(entry, "exit_price_0", price[legs[0]]);
      }
      if (closeAbs1 > 0) {
        const closedSigned1 = (liveQ1Signed > 0 ? 1 : -1) * closeAbs1;
        const entryPx1 = numField(entry, "entry_price_1");
        if (entryPx1 !== undefined) {
          pnlUsdRealisedDelta += (price[legs[1]] - entryPx1) * closedSigned1;
        }
        setField(
          entry,
          "qty_1",
          Math.sign(liveQ1Signed) *
            Math.max(0, Math.abs(liveQ1Signed) - closeAbs1),
        );
        setField(entry, "exit_order_1", "RedisOnly");
        setField(entry, "exit_price_1", price[legs[1]]);
      }

      // Full-close route if both legs hit zero (or were skipped to zero)
      const afterQ0 = Math.abs(numField(entry, "qty_0") ?? 0);
      const afterQ1 = Math.abs(numField(entry, "qty_1") ?? 0);
      const willZero = afterQ0 <= 1e-12 && afterQ1 <= 1e-12;

      if (willZero) {
        if (!closingCondition) {
          throw new ValidationError(
            `Partial ${label} would fully close; provide closingCondition (TP|SL|z-score) to proceed.`,
          );
        }
        Object.assign(entry as Record<string, unknown>, {
          positions:
            closingCondition === "TP" || closingCondition === "SL" ? 2 : 0,
          entry_dt: null,
          pos_size: 0,
          entry_price_0: 0,
          entry_price_1: 0,
          entry_order_0: null,
          entry_order_1: null,
          qty_0: 0,
          qty_1: 0,
          exit_price_0: price[legs[0]],
          exit_price_1: price[legs[1]],
          exit_order_0: "RedisOnly",
          exit_order_1: "RedisOnly",
          exit_dt: new Date().toISOString(),
          pair: normPair,
          dollar_pnl:
            (numField(entry, "dollar_pnl") ?? 0) + pnlUsdRealisedDelta,
        });
      } else {
        // Keep open, conservatively scale pos_size by the smaller leg’s closed fraction
        const oldPosSize = numField(entry, "pos_size") ?? 0;
        const frac0 = liveQ0 > 0 ? (liveQ0 - afterQ0) / liveQ0 : 0;
        const frac1 = liveQ1 > 0 ? (liveQ1 - afterQ1) / liveQ1 : 0;
        const closedFrac = Math.max(0, Math.min(1, Math.min(frac0, frac1)));
        const newPosSize = oldPosSize * (1 - closedFrac);
        Object.assign(entry as Record<string, unknown>, {
          positions: 1,
          pos_size: newPosSize,
          pair: normPair,
          dollar_pnl:
            (numField(entry, "dollar_pnl") ?? 0) + pnlUsdRealisedDelta,
        });
      }

      sizeBeforeClose = numField(entry, "pos_size") ?? 0;
    } else {
      // CLOSE
      if ((numField(entry, "positions") ?? 0) !== 1)
        throw new ValidationError(
          `Pair does not have an open position on redis-only close on ${acctName}`,
        );

      sizeBeforeClose = numField(entry, "pos_size") ?? 0;

      const q0 = numField(entry, "qty_0") ?? 0;
      const q1 = numField(entry, "qty_1") ?? 0;

      const p0 = Number((await binance.get24hrTicker(legs[0])).lastPrice);
      const p1 = Number((await binance.get24hrTicker(legs[1])).lastPrice);

      const e0 = numField(entry, "entry_price_0") ?? 0;
      const e1 = numField(entry, "entry_price_1") ?? 0;

      pnlUsdRealised = (p0 - e0) * q0 + (p1 - e1) * q1;

      const newPos =
        closingCondition === "TP" || closingCondition === "SL" ? 2 : 0;

      Object.assign(entry as Record<string, unknown>, {
        positions: newPos,
        entry_dt: null,
        pos_size: 0,
        entry_price_0: 0,
        entry_price_1: 0,
        entry_order_0: null,
        entry_order_1: null,
        qty_0: 0,
        qty_1: 0,
        exit_price_0: p0,
        exit_price_1: p1,
        exit_order_0: "RedisOnly",
        exit_order_1: "RedisOnly",
        exit_dt: new Date().toISOString(),
        pair: normPair,
        dollar_pnl: pnlUsdRealised,
      });

      meta.push(
        { legIndex: 0, symbol: legs[0], qty: q0, exitPrice: p0 },
        { legIndex: 1, symbol: legs[1], qty: q1, exitPrice: p1 },
      );
    }
  } catch (err) {
    const msg = (err as Error).message ?? "Unknown error";

    // Attempt to record failed order
    try {
      await saveTradingOrder({
        userName: user.userName,
        userEmail: user.email,
        imageUrl: user.imageUrl,
        userId: user.id,

        accountId: acctId,
        accountName: acctBinanceName,
        platform: Platform.Redis,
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
        orderId: "RedisOnly",
        pairName: normPair,
        posSummary: "NA",
        netPnl: "NA",
        meta: {
          error: msg,
          meta,
          redisData: entry,
          user,
        } as InputJsonValue,
      });
    } catch {
      // keep original error
    }

    throw err instanceof ValidationError ? err : new RedisError(msg);
  }

  /* ------------------------------------------------------------------
   * PERSISTENCE POLICY (mirror manual OC)
   * ------------------------------------------------------------------ */
  const all: Record<string, PairEntry> = JSON.parse(
    (await redis.get(acctName)) || "{}",
  );

  (entry as Record<string, unknown>).pair = normPair;

  const legacyLoaded = isLegacyKey(loadedKey);
  const canonicalExists = Object.prototype.hasOwnProperty.call(all, normPair);

  all[loadedKey] = entry; // always update original key the user targeted
  if (canonicalExists && loadedKey !== normPair) {
    all[normPair] = entry; // mirror if canonical already exists
  }

  await redis.set(acctName, JSON.stringify(all));

  // Summary & TradingOrder record
  const q0 = numField(entry, "qty_0") ?? 0;
  const q1 = numField(entry, "qty_1") ?? 0;

  const sizeForSummary =
    mode === "OPEN" ? (numField(entry, "pos_size") ?? 0) : sizeBeforeClose;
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
    platform: Platform.Redis,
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
    orderId: "RedisOnly",
    pairName: normPair,
    posSummary,
    netPnl: finalPnl,
    meta: {
      pairData: meta,
      redisData: entry,
      user,
    } as InputJsonValue,
  });

  const summary = [
    mode === "OPEN"
      ? "Position OPENED"
      : mode === "REDUCE"
        ? "Position PARTIALLY CLOSED (Redis-only)"
        : "Position CLOSED",
    `pair ${normPair}`,
    `Current Qty {${baseSyms[0]}:${Math.abs(q0)}, ${baseSyms[1]}:${Math.abs(q1)}}`,
    `Size ${fmtUsd(sizeForSummary)}`,
    `PnL ${finalPnl}`,
    `Leverage ${numField(entry, "leverage") ?? 1}x`,
    legacyLoaded
      ? `(wrote back to ${loadedKey}, ${canonicalExists ? "mirrored canonical" : "no canonical mirror"})`
      : `(canonical write ${loadedKey})`,
  ].join(" • ");

  log(summary);

  const result: RedisOCResponseExt & {
    currentQty?: Record<string, number>;
  } = {
    success: true,
    account,
    mode,
    pair: normPair,
    symbol1: `${baseSyms[0]} (${q0})`,
    symbol2: `${baseSyms[1]} (${q1})`,
    price: sizeForSummary,
    leverage: `${numField(entry, "leverage") ?? 1}x`,
    pnl: finalPnl,
    closingCondition,
    confirm: true,
    summary,
    currentQty: { [baseSyms[0]]: Math.abs(q0), [baseSyms[1]]: Math.abs(q1) },
  };
  return JSON.stringify(result);
}