/**********************************************************************
 * redis_dashboard_fn.ts
 * Returns table rows + balance labels for one account’s Redis snapshot.
 * 𝑬𝒎𝒐𝒋𝒊 𝒍𝒐𝒈𝒈𝒊𝒏𝒈 𝒖𝒑𝒅𝒂𝒕𝒆 – matches compare_positions / open_close tools
 *********************************************************************/

import prisma from "@/lib/db/prisma";
import { getRedis } from "@/lib/redis/redis";
import type { ChatCompletionTool } from "openai/resources";
import {
  BALANCE_KEYS,
  DATATYPES_KEYS,
  type LabelData,
  type LiveColumns,
  type LiveEntry,
  type RawBalance,
  type RawPrmEntry,
  type RawZpnlEntry,
  type RedisDashboardArgs,
  type RedisDashboardResponse,
  type RedisDbEntry,
  type RowData,
} from "../types";
import { logWithLevel } from "../utils/tool-utils";

/* ───────── ChatGPT tool spec ───────── */
export const redisDashboardSpec: ChatCompletionTool = {
  type: "function",
  function: {
    name: "redis_dashboard",
    description:
      "Return rows + balance labels for an account from Redis (ready for coloured JSON tables).",
    parameters: {
      type: "object",
      properties: {
        account: { type: "string" },
        data_types: {
          type: "array",
          // OpenAPI schemas are plain JSON. Keep as "string"; runtime enforces valid keys.
          items: { type: "string" },
          description:
            "Columns / labels to include.  Use 'all_data_types' or 'all_balance' for everything.",
        },
        symbol_names: {
          type: "array",
          items: { type: "string" },
          nullable: true,
        },
      },
      required: ["account", "data_types"],
    },
  },
};

/* ───────── helpers & constants ───────── */

const round2 = (num: number): number => Math.round(num * 100) / 100;
const isLegacyKey = (k: string): boolean => /^pair_/i.test(k);
const splitPair = (pair: string): [string, string] => {
  const [a, b] = pair.split("_");
  return [a ?? "", b ?? ""];
};
const toBase = (sym: string): string => sym.replace(/USDT$/i, "");

/* ───────── main handler ───────── */
export async function handleRedisDashboard(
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
  args: RedisDashboardArgs,
  push?: (msg: string) => void,
): Promise<string> {
  /* ----------  logger helper  ---------- */
  const identifier = args.account.trim().toLowerCase();
  const log = (m: string, lvl: "INFO" | "WARN" | "ERROR" = "INFO") =>
    logWithLevel(`<${identifier} dash> ${m}`, lvl, push);

  log("🚦 Starting Redis dashboard.");

  const dataTypes = args.data_types.map((d) => d.toLowerCase());
  const symbolFilter = (args.symbol_names ?? []).map((s) => s.toUpperCase());

  if (symbolFilter.length) log(`🔎  Symbol filter: ${symbolFilter.join(", ")}`);

  const account = await prisma.account.findFirst({
    where: {
      OR: [{ redisName: identifier }, { binanceName: identifier }],
    },
    select: { redisName: true, balance: true, leverage: true },
  });
  if (!account) {
    throw new Error(`Account '${identifier}' not found.`);
  }

  /* ----------  pull all Redis keys  ---------- */
  const redis = await getRedis();
  const [dbS, zpnlS, prmS, balS, liveS] = await Promise.all([
    redis.get(account.redisName),
    redis.get(`${account.redisName}_zpnl`),
    redis.get(`${account.redisName}_params`),
    redis.get(`${account.redisName}_balance`),
    redis.get(`${account.redisName}_live`),
  ]);

  /* ----------  parse snapshots  ---------- */
  const rawDb: Record<string, RedisDbEntry> = dbS ? JSON.parse(dbS) : {};
  const rawZpnl: Record<string, RawZpnlEntry> = zpnlS ? JSON.parse(zpnlS) : {};
  const rawPrm: Record<string, RawPrmEntry> = prmS ? JSON.parse(prmS) : {};
  const rawBal: RawBalance = balS
    ? JSON.parse(balS)
    : { balance: 0, avail_balance: 0, earn_balance: 0, spot_balance: 0 };
  const cols: LiveColumns = liveS
    ? JSON.parse(liveS)
    : { symbol: {}, positionAmt: {}, unrealizedProfit: {} };

  /* ----------  build rows (if requested)  ---------- */
  const wantAll = dataTypes.includes("all_data_types");
  const includesRows = dataTypes.some((d) =>
    (DATATYPES_KEYS as readonly string[]).includes(d),
  );
  const onlyBalances = dataTypes.every((d) =>
    (BALANCE_KEYS as readonly string[]).includes(d),
  );

  let rows: RowData[] = [];
  if (wantAll || (includesRows && !onlyBalances)) {
    rows = Object.entries(rawDb)
      .filter(([, e]) => {
        const [s0, s1] = splitPair(e.pair);
        const b0 = toBase(s0);
        const b1 = toBase(s1);
        if (!symbolFilter.length) return true;
        // Accept either base symbols or USDT-suffixed symbols in the filter
        return (
          symbolFilter.includes(s0) ||
          symbolFilter.includes(s1) ||
          symbolFilter.includes(b0) ||
          symbolFilter.includes(b1)
        );
      })
      .map(([pairKey, e]) => {
        const legacy = isLegacyKey(pairKey);

        // Tolerant lookups: prefer same-key match; fallback to canonical pair name
        const zp = rawZpnl[pairKey] ??
          rawZpnl[e.pair] ?? { pnl: 0, z_score: 0 };
        const prm = rawPrm[pairKey] ??
          rawPrm[e.pair] ?? { entry_zscore: 0, exit_zscore: 0, tp: 0, sl: 0 };

        const [s0Full, s1Full] = splitPair(e.pair);
        const s0 = toBase(s0Full);
        const s1 = toBase(s1Full);

        const dollarPnl = zp.pnl * e.leverage * e.pos_size;

        // Output rules:
        // - Type 1 (legacy): pair = "pair_XX", include pair_name
        // - Type 2 (canonical): pair = canonical, omit pair_name
        const r: RowData = {
          pair: legacy ? pairKey : e.pair,
          positions: `${e.positions} (${e.positions === 1 ? "OPEN" : "CLOSE"})`,
          symbol1: s0,
          symbol2: s1,
          ...(legacy ? { pair_name: e.pair } : {}),
        };

        if (wantAll || dataTypes.includes("qty_0"))
          r.quantity_P1 = round2(e.qty_0);
        if (wantAll || dataTypes.includes("qty_1"))
          r.quantity_P2 = round2(e.qty_1);
        if (wantAll || dataTypes.includes("pos_size"))
          r.pos_size = round2(e.pos_size);
        if (wantAll || dataTypes.includes("leverage")) r.leverage = e.leverage;
        if (wantAll || dataTypes.includes("z_score"))
          r.zscore = round2(zp.z_score);
        if (wantAll || dataTypes.includes("entry_zscore"))
          r.entry_zscore = prm.entry_zscore;
        if (wantAll || dataTypes.includes("exit_zscore"))
          r.exit_zscore = prm.exit_zscore;
        if (wantAll || dataTypes.includes("tp")) r.TP = round2(prm.tp);
        if (wantAll || dataTypes.includes("sl")) r.SL = round2(prm.sl);
        if (wantAll || dataTypes.includes("dollar_pnl"))
          r.dollar_pnl = round2(dollarPnl);

        return r;
      });
  }

  /* ----------  build live + label data  ---------- */
  const liveEntries: LiveEntry[] = Object.keys(cols.symbol).map((k) => ({
    symbol: cols.symbol[k],
    positionAmt: cols.positionAmt[k],
    unrealizedProfit: cols.unrealizedProfit[k],
  }));

  const labels: LabelData = {};
  const wantAllBalance =
    wantAll ||
    dataTypes.includes("all_balance") ||
    dataTypes.includes("overall_balance");

  const unrealizedPnL = liveEntries.reduce(
    (s, e) => s + parseFloat(e.unrealizedProfit),
    0,
  );
  const marginBal = rawBal.balance + unrealizedPnL;

  if (wantAllBalance || dataTypes.includes("unrealized_pnl"))
    labels.unrealized_pnl = round2(unrealizedPnL);
  if (wantAllBalance || dataTypes.includes("margin_balance"))
    labels.margin_balance = round2(marginBal);
  if (wantAllBalance || dataTypes.includes("overall_balance")) {
    const overall = rawBal.earn_balance + rawBal.spot_balance + marginBal;
    labels.overall_balance = round2(overall);
  }
  if (wantAllBalance || dataTypes.includes("balance_used")) {
    const overall = rawBal.earn_balance + rawBal.spot_balance + marginBal;
    const used =
      overall > 0
        ? (Math.abs(rawBal.avail_balance - rawBal.balance) / overall) * 100
        : 0;
    labels.balance_used = round2(used);
  }
  if (wantAllBalance || dataTypes.includes("return_percent")) {
    const overall = rawBal.earn_balance + rawBal.spot_balance + marginBal;
    const baseline = account.balance;
    const retPct = baseline > 0 ? ((overall - baseline) / baseline) * 100 : 0;
    labels.return_percent = round2(retPct);
  }
  if (wantAllBalance || dataTypes.includes("avail_balance"))
    labels.avail_balance = round2(rawBal.avail_balance);
  if (wantAllBalance || dataTypes.includes("earn_balance"))
    labels.earn_balance = round2(rawBal.earn_balance);
  if (wantAllBalance || dataTypes.includes("spot_balance"))
    labels.spot_balance = round2(rawBal.spot_balance);

  labels.baseline_balance = account.balance;
  labels.leverage = account.leverage;

  log(`🏷️  Prepared ${Object.keys(labels).length} label fields`);

  /* ----------  final payload  ---------- */
  const payload: RedisDashboardResponse = {
    account: identifier,
    row_data: rows.length ? rows : "No pairs to show",
    label_data: labels,
  };
  return JSON.stringify(payload);
}
