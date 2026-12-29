import prisma from "@/lib/db/prisma";
import { getRedis } from "@/lib/redis/redis";
import { BinanceFuturesClient, PositionRisk } from "../utils/binance-fn";
import { getHedgeMode } from "@/lib/binance/binance-utils";
import { saveTradingOrder } from "../utils/db-fn";
import { logWithLevel, buildPosSummary } from "../utils/tool-utils";
import { OrderMode, OrderStatus, Platform, Strategy } from "@prisma/client";
import { BinanceOCArgs } from "../types";
import { randomUUID } from "crypto";
import type { ChatCompletionTool } from "openai/resources";
import type { InputJsonValue } from "@prisma/client/runtime/library";

// helpers
import { fmtUsd, buildNetPnl } from "../helpers/all-helpers"
import {
  kvPreview,
  needStr,
  normalizeSymbol,
  roundToDp,
  OCResp,
  getOrderWithRetry
} from "../helpers/binance_oc_helpers"

export const binanceOpenCloseSpec: ChatCompletionTool = {
  type: "function",
  function: {
    name: "binance_open_close",
    description:
      "OPEN or CLOSE a single-leg Binance futures position.\n" +
      "Call once without confirm=true to preview, then again with confirm=true & previewId to execute.\n" +
      "Direct execution is also supported: set confirm=true WITHOUT previewId to execute the provided qty immediately.",
    parameters: {
      type: "object",
      properties: {
        operation: { type: "string", enum: ["open", "close"] },
        account: { type: "string" },
        symbol: { type: "string" },
        positionSide: { type: "string", enum: ["LONG", "SHORT"] },
        leverage: { type: "number" },
        orderType: { type: "string", enum: ["MARKET"], default: "MARKET" },
        price: { type: "number" },
        qty: { type: "number" },
        previewId: { type: "string" },
        confirm: { type: "boolean", default: false },
      },
      required: ["operation", "account", "symbol", "positionSide", "qty"],
    },
  },
};

export async function handleBinanceOpenClose(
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
  raw: BinanceOCArgs,
  push?: (l: string) => void,
): Promise<string> {
  const operation = needStr(raw.operation, "operation") as "open" | "close";
  const account = needStr(raw.account, "account");
  const symbolIn = needStr(raw.symbol, "symbol");
  const positionSide = needStr(raw.positionSide, "positionSide") as
    | "LONG"
    | "SHORT";
  const rawPx = typeof raw.price === "number" ? raw.price : undefined;
  const rawQty = typeof raw.qty === "number" ? raw.qty : undefined;
  const previewId = raw.previewId;
  const confirm = !!raw.confirm;
  const leverageIn =
    typeof raw.leverage === "number" ? raw.leverage : undefined;

  const acctKey = account.toLowerCase();
  const symbol = normalizeSymbol(symbolIn);
  const baseSym = symbol.replace(/USDT$/, "");

  const acct = await prisma.account.findFirst({
    where: { OR: [{ redisName: acctKey }, { binanceName: acctKey }] },
  });
  if (!acct) {
    return JSON.stringify(<OCResp>{
      success: false,
      operation,
      account,
      symbolQty: `${symbol} (${rawQty ?? 0})`,
      price: 0,
      leverage: `${leverageIn ?? 0}x`,
      pnl: "NA",
      confirm,
      summary: `Account '${acctKey}' is invalid for binance ${baseSym}.`,
      error: `Account '${acctKey}' is invalid for binance ${baseSym}.`,
    });
  }

  const apiKey = process.env[acct.keyName]!;
  const apiSecret = process.env[acct.secretName]!;
  const client = new BinanceFuturesClient({ apiKey, apiSecret });
  const redis = await getRedis();

  const log = (m: string, lvl: "INFO" | "WARN" | "ERROR" = "INFO") =>
    logWithLevel(
      `<${acctKey} binance ${operation} ${baseSym}> ${m}`,
      lvl,
      push,
    );

  // precision info
  const exch = await client.getExchangeInfo();
  const sInfo = exch.symbols.find((s) => s.symbol === symbol);
  if (!sInfo) {
    return JSON.stringify(<OCResp>{
      success: false,
      operation,
      account,
      symbolQty: `${symbol} (${rawQty ?? 0})`,
      price: 0,
      leverage: `${leverageIn ?? acct.leverage ?? 0}x`,
      pnl: "NA",
      confirm,
      summary: `Symbol ${symbol} not supported on ${acctKey}`,
      error: `Symbol ${symbol} not supported on ${acctKey}`,
    });
  }
  const qPrec = sInfo.quantityPrecision ?? 3;

  // last price & notional helper
  const last = await client.get24hrTicker(symbol);
  const lastPx = Number(last.lastPrice);
  const notional = (qtyNum: number, px?: number) => qtyNum * (px ?? lastPx);

  // PREVIEW
  if (!confirm) {
    if (!rawQty || rawQty <= 0) {
      return JSON.stringify(<OCResp>{
        success: false,
        operation,
        account,
        symbolQty: `${symbol} (${rawQty ?? 0})`,
        price: 0,
        leverage: `${leverageIn ?? acct.leverage ?? 0}x`,
        pnl: "NA",
        confirm: false,
        summary: `Qty ${rawQty} is invalid for ${symbol} on ${acct.redisName}`,
        error: `Qty ${rawQty} is invalid for ${symbol} on ${acct.redisName}`,
      });
    }
    const pid = randomUUID();
    const lev = leverageIn ?? (acct.leverage || 1);
    await redis.set(
      kvPreview(pid),
      JSON.stringify({ ...raw, qty: rawQty, lev, px: rawPx }),
      { EX: 120 },
    );

    const sz = notional(rawQty, rawPx);
    const preview: OCResp = {
      success: true,
      operation,
      account,
      symbolQty: `${symbol} (${rawQty})`,
      price: sz,
      leverage: `${lev}x`,
      pnl: "NA",
      previewId: pid,
      confirm: false,
      summary: [
        `Preview ${operation.toUpperCase()}`,
        `${baseSym} (${rawQty})`,
        fmtUsd(sz),
        `Leverage ${lev}x`,
        `previewId=${pid}`,
      ].join(" • "),
    };
    return JSON.stringify(preview);
  }

  // CONFIRM (supports direct execution)
  let execQty = rawQty ?? 0;
  let execPx = rawPx;
  let lev = leverageIn ?? acct.leverage ?? 1;

  if (previewId) {
    const cache = await redis.get(kvPreview(previewId));
    if (!cache) {
      return JSON.stringify(<OCResp>{
        success: false,
        operation,
        account,
        symbolQty: `${symbol} (${rawQty ?? 0})`,
        price: 0,
        leverage: `${lev}x`,
        pnl: "NA",
        confirm: true,
        summary: `PreviewId expired or invalid on ${acct.redisName} for ${baseSym}`,
        error: `PreviewId expired or invalid on ${acct.redisName} for ${baseSym}`,
      });
    }
    const pv = JSON.parse(cache) as { qty: number; px?: number; lev: number };
    await redis.del(kvPreview(previewId));
    execQty = pv.qty;
    execPx = pv.px;
    lev = pv.lev;
  }

  if (!execQty || execQty <= 0) {
    return JSON.stringify(<OCResp>{
      success: false,
      operation,
      account,
      symbolQty: `${symbol} (${execQty})`,
      price: 0,
      leverage: `${lev}x`,
      pnl: "NA",
      confirm: true,
      summary: `Qty ${execQty} is invalid for ${symbol} on ${acct.redisName}`,
      error: `Qty ${execQty} is invalid for ${symbol} on ${acct.redisName}`,
    });
  }

  // Hedge/one-way
  const hedge = await getHedgeMode().catch(() => true);

  // Precision-safe quantity
  const { str: qtyStr, num: qtyNum } = roundToDp(execQty, qPrec);
  if (qtyNum <= 0) {
    return JSON.stringify(<OCResp>{
      success: false,
      operation,
      account,
      symbolQty: `${symbol} (${execQty})`,
      price: 0,
      leverage: `${lev}x`,
      pnl: "NA",
      confirm: true,
      summary: `Computed qty for ${symbol} below precision ${qPrec}`,
      error: `Computed qty for ${symbol} below precision ${qPrec}`,
    });
  }

  try {
    // OPEN: set leverage
    if (operation === "open" && lev) {
      await client.changeLeverage(symbol, lev);
      log(`Leverage set to ${lev}x for ${symbol} on ${acct.redisName}`);
    }

    // CLOSE: clamp to live
    let finalQtyStr = qtyStr;
    let finalQtyNum = qtyNum;
    let unrealBefore = 0;

    if (operation === "close") {
      const list = (await client.getPositionRisk(symbol)) as PositionRisk[];
      const p = list.find(
        (x) => x.symbol === symbol && x.positionSide === positionSide,
      );
      const live = p ? Math.abs(Number(p.positionAmt)) : 0;
      const clamped = Math.min(qtyNum, live);
      const r = roundToDp(clamped, qPrec);
      finalQtyNum = r.num;
      finalQtyStr = r.str;

      if (p && Number(p.entryPrice) > 0) {
        const posAmt = Number(p.positionAmt); // signed in BOTH, abs in hedge sides
        const sign = positionSide === "LONG" ? 1 : -1;
        const estUnreal = (lastPx - Number(p.entryPrice)) * sign * posAmt;
        unrealBefore = Number.isFinite(estUnreal) ? estUnreal : 0;
      }

      if (finalQtyNum === 0) {
        const resp: OCResp = {
          success: true,
          operation,
          account,
          symbolQty: `${symbol} (0)`,
          price: 0,
          leverage: `${lev}x`,
          pnl: "NA",
          executedQty: 0,
          confirm: true,
          summary: `Nothing to close for ${symbol} ${positionSide} on ${acct.redisName}`,
        };
        return JSON.stringify(resp);
      }
    }

    // side
    const side =
      operation === "open"
        ? positionSide === "LONG"
          ? "BUY"
          : "SELL"
        : positionSide === "LONG"
          ? "SELL"
          : "BUY";

    // MARKET only
    const order = await client.createOrder({
      symbol,
      side,
      type: "MARKET",
      positionSide: hedge ? positionSide : "BOTH",
      quantity: finalQtyStr,
    });

    // -2013 is possible immediately after createOrder; retry getOrder
    const st = await getOrderWithRetry(
      client,
      symbol,
      order.orderId,
      8,
      160,
      log,
    );
    const avgPrice = Number(st.avgPrice) || lastPx;

    const sz = notional(finalQtyNum, execPx ?? avgPrice);
    const pnlStr =
      operation === "close" ? buildNetPnl(-unrealBefore, sz) : "NA";

    const posSummary = buildPosSummary(
      finalQtyNum * (positionSide === "LONG" ? 1 : -1),
      baseSym,
      0,
      "",
      sz,
      lev,
    );

    await saveTradingOrder({
      userName: user.userName,
      userEmail: user.email,
      imageUrl: user.imageUrl,
      userId: user.id,

      accountId: acct.id,
      accountName: acct.binanceName,
      platform: Platform.Binance,
      strategy: (acct.strategy ?? Strategy.None) as Strategy,
      symbols: [baseSym],
      mode: operation === "open" ? OrderMode.OPEN : OrderMode.CLOSE,
      status: OrderStatus.Success,
      messageId: assistantMessageId,
      orderId: String(order.orderId),
      posSummary,
      netPnl: pnlStr,
      meta: {
        symbol,
        qty: finalQtyStr,
        positionSide,
        hedgeMode: hedge,
        user,
      } as InputJsonValue,
    });

    const resp: OCResp = {
      success: true,
      operation,
      account,
      symbolQty: `${symbol} (${finalQtyStr})`,
      price: sz,
      leverage: `${lev}x`,
      pnl: pnlStr,
      executedQty: finalQtyNum,
      orderId: order.orderId,
      avgPrice,
      confirm: true,
      summary: `Position ${operation.toUpperCase()} • ${posSummary} • PnL ${pnlStr} • orderId ${order.orderId}`,
    };
    log(resp.summary || "No summary generated.");
    return JSON.stringify(resp);
  } catch (e) {
    const msg = (e as Error)?.message ?? "Unknown error";

    // -2022 retry for CLOSE with refreshed live size
    if (
      operation === "close" &&
      (msg.includes('"code":-2022') ||
        msg.toLowerCase().includes("reduceonly order is rejected"))
    ) {
      try {
        const list = (await client.getPositionRisk(symbol)) as PositionRisk[];
        const p = list.find(
          (x) => x.symbol === symbol && x.positionSide === positionSide,
        );
        const live = p ? Math.abs(Number(p.positionAmt)) : 0;
        const r = roundToDp(Math.min(live, rawQty ?? live), qPrec);
        if (r.num > 0) {
          const retrySide = positionSide === "LONG" ? "SELL" : "BUY";
          const order = await client.createOrder({
            symbol,
            side: retrySide,
            type: "MARKET",
            positionSide,
            quantity: r.str,
          });
          const st = await getOrderWithRetry(
            client,
            symbol,
            order.orderId,
            8,
            160,
            log,
          );
          const avgPrice = Number(st.avgPrice) || lastPx;
          const sz = notional(r.num, avgPrice);

          await saveTradingOrder({
            userName: user.userName,
            userEmail: user.email,
            imageUrl: user.imageUrl,
            userId: user.id,
            accountId: acct.id,
            accountName: acct.binanceName,
            platform: Platform.Binance,
            strategy: (acct.strategy ?? Strategy.None) as Strategy,
            symbols: [baseSym],
            mode: OrderMode.CLOSE,
            status: OrderStatus.Success,
            messageId: assistantMessageId,
            orderId: String(order.orderId),
            posSummary: buildPosSummary(
              r.num * (positionSide === "LONG" ? 1 : -1),
              baseSym,
              0,
              "",
              sz,
              lev,
            ),
            netPnl: "NA",
            meta: { retry: true, error: msg, user } as InputJsonValue,
          });

          const resp: OCResp = {
            success: true,
            operation,
            account,
            symbolQty: `${symbol} (${r.str})`,
            price: sz,
            leverage: `${lev}x`,
            pnl: "NA",
            executedQty: r.num,
            orderId: order.orderId,
            avgPrice,
            confirm: true,
            summary: `Position CLOSE (retry) • ${symbol} ${positionSide} ${r.str} • orderId ${order.orderId}`,
          };
          return JSON.stringify(resp);
        }
      } catch {
        // fall through
      }
    }

    await saveTradingOrder({
      userName: user.userName,
      userEmail: user.email,
      imageUrl: user.imageUrl,
      userId: user.id,
      accountId: acct.id,
      accountName: acct.binanceName,
      platform: Platform.Binance,
      strategy: (acct.strategy ?? Strategy.None) as Strategy,
      symbols: [baseSym],
      mode: operation === "open" ? OrderMode.OPEN : OrderMode.CLOSE,
      status: OrderStatus.Failed,
      messageId: assistantMessageId,
      orderId: "Error",
      posSummary: "NA",
      netPnl: "NA",
      meta: {
        error: msg,
        symbol,
        positionSide,
        qty: rawQty,
        user,
      } as InputJsonValue,
    });

    const failed: OCResp = {
      success: false,
      operation,
      account,
      symbolQty: `${symbol} (${rawQty ?? 0})`,
      price: 0,
      leverage: `${leverageIn ?? acct.leverage ?? 0}x`,
      pnl: "NA",
      executedQty: 0,
      confirm: true,
      summary: `Failed to ${operation.toUpperCase()} ${baseSym}: ${msg}`,
      error: msg,
    };
    log(failed.summary || "No Error Summary", "ERROR");
    return JSON.stringify(failed);
  }
}
