// compare-positions-fn.ts
import prisma from "@/lib/db/prisma";
import { getRedis } from "@/lib/redis/redis";
import type { ChatCompletionTool } from "openai/resources";
import type {
  CompareArgs,
  CompareResponse,
  DetailedLeg,
  PairEntry,
  PairLegComparison,
  Side,
  SimilarInfo,
} from "../types";
import { getBinance } from "../utils/binance-fn";
import { logWithLevel } from "../utils/tool-utils";

export const comparePositionsSpec: ChatCompletionTool = {
  type: "function",
  function: {
    name: "compare_positions",
    description:
      "Return quantity and leverage comparison (per symbol-side) between Prisma, Redis, and Binance.\n" +
      "Specify exactly one of:\n" +
      "  • `account`: a single Redis/Binance account name\n" +
      "  • `all`: true to compare every account",
    parameters: {
      type: "object",
      properties: {
        account: {
          type: "string",
          description:
            "Single account identifier; mutually exclusive with `all`.",
        },
        all: {
          type: "boolean",
          description:
            "If true, compare _all_ accounts in parallel; mutually exclusive with `account`.",
        },
      },
      required: [],
    },
  },
};

/* ───────── helpers ───────── */
const oppSide = (s: Side): Side => (s === "LONG" ? "SHORT" : "LONG");
const isLegacyKey = (k: string): boolean => /^pair_/i.test(k);

/* Optional leverage on some SDKs; symbol and positionAmt are required */
type PositionRiskLike = {
  symbol: string;
  positionAmt: string;
} & Partial<{
  leverage: string;
}>;

/* ------------------------------------------------------------------------ */
/**
 * Compare one account’s positions.
 * Emits human-friendly emoji logs the whole way through.
 */
export async function compareSingleAccount(
  user: {
    id: string;
    userName: string;
    email: string;
    imageUrl: string;
    firstName?: string;
    lastName?: string;
    role: string;
  },
  conversationId: string,
  accountId: string,
  push?: (line: string) => void,
): Promise<CompareResponse> {
  const log = (
    msg: string,
    level: "DEBUG" | "INFO" | "WARN" | "ERROR" = "INFO",
  ) => logWithLevel(`[${accountId} compare] ${msg}`, level, push);

  /* 1️⃣  Locate account in Prisma --------------------------------------- */
  const acct = await prisma.account.findFirst({
    where: {
      OR: [{ redisName: accountId }, { binanceName: accountId }],
    },
    select: { redisName: true, leverage: true },
  });
  if (!acct) {
    throw new Error(`Account '${accountId}' not found on compare positions.`);
  }

  /* 2️⃣  Pull snapshot from Redis ---------------------------------------- */
  const redis = await getRedis();
  const raw = await redis.get(acct.redisName);
  if (!raw) {
    throw new Error(
      `Redis snapshot '${acct.redisName}' not found on compare positions.`,
    );
  }
  const pairs = JSON.parse(raw) as Record<string, PairEntry>;

  /* 3️⃣  Aggregate Redis positions --------------------------------------- */
  const redisAgg = new Map<string, { qty: number; lev: number }>();
  const details = new Map<string, DetailedLeg[]>();
  const redisNet = new Map<string, number>();
  const skipPairsList: string[] = [];

  const trueLev = acct.leverage;

  // Iterate with keys to respect Type-1/Type-2 pair naming
  for (const [pairKey, entry] of Object.entries(pairs)) {
    const qty0 =
      typeof entry.qty_0 === "string"
        ? parseFloat(entry.qty_0)
        : (entry.qty_0 ?? 0);
    const qty1 =
      typeof entry.qty_1 === "string"
        ? parseFloat(entry.qty_1)
        : (entry.qty_1 ?? 0);

    const displayPair = isLegacyKey(pairKey) ? pairKey : entry.pair;

    if (qty0 === 0 && qty1 === 0) {
      skipPairsList.push(displayPair);
      continue;
    }

    const [sym0, sym1] = entry.pair.split("_");
    const lev0 = entry.leverage ?? trueLev;

    const legs: ReadonlyArray<[string, number]> = [
      [sym0, qty0],
      [sym1, qty1],
    ];
    for (const [sym, qty] of legs) {
      const side: Side = qty < 0 ? "SHORT" : "LONG";
      const key = `${sym}_${side}`;
      const prev = redisAgg.get(key) ?? { qty: 0, lev: lev0 };
      redisAgg.set(key, { qty: prev.qty + qty, lev: lev0 });

      redisNet.set(sym, (redisNet.get(sym) ?? 0) + qty);

      const arr = details.get(key) ?? [];
      arr.push({ pair: displayPair, qty });
      details.set(key, arr);
    }
  }

  /* 4️⃣  Fetch live Binance positions ------------------------------------ */
  const binClient = await getBinance(accountId);
  const binPositions = (await binClient.futuresPositionRisk()) as PositionRiskLike[];

  const binAgg = new Map<string, { qty: number; lev: number }>();
  const binNet = new Map<string, number>();

  for (const pos of binPositions) {
    const qty = parseFloat(pos.positionAmt);
    if (qty === 0) continue;
    const lev = typeof pos.leverage === "string" ? parseInt(pos.leverage, 10) : 0;
    const side: Side = qty > 0 ? "LONG" : "SHORT";
    const key = `${pos.symbol}_${side}`;
    binAgg.set(key, { qty, lev });
    binNet.set(pos.symbol, (binNet.get(pos.symbol) ?? 0) + qty);
  }

  /* 5️⃣  Compare Redis vs Binance --------------------------------------- */
  const comparison: CompareResponse["comparison"] = {};
  const diffs: string[] = [];
  const allKeys = Array.from(new Set([...redisAgg.keys(), ...binAgg.keys()]));

  for (const key of allKeys) {
    const [symbol, sideStr] = key.split("_");
    const side = sideStr as Side;
    const r = redisAgg.get(key) ?? { qty: 0, lev: 0 };
    const b = binAgg.get(key) ?? { qty: 0, lev: 0 };

    const qtyMatch = Math.abs(r.qty - b.qty) < 0.01;
    const levMatch = r.lev === b.lev;

    let diffMsg = "";
    if (!qtyMatch) {
      const opposite = oppSide(side);
      const oppKey = `${symbol}_${opposite}`;
      const bOpp = binAgg.get(oppKey);
      const rOpp = redisAgg.get(oppKey);

      if (
        r.qty !== 0 &&
        b.qty === 0 &&
        bOpp &&
        Math.abs(r.qty) === Math.abs(bOpp.qty)
      ) {
        diffMsg = `Side mismatch (Redis ${side} ↔ Binance ${opposite})`;
      } else if (
        b.qty !== 0 &&
        r.qty === 0 &&
        rOpp &&
        Math.abs(b.qty) === Math.abs(rOpp.qty)
      ) {
        diffMsg = `Side mismatch (Redis ${opposite} ↔ Binance ${side})`;
      }
    }

    if (!diffMsg) {
      if (!qtyMatch) diffMsg += `Qty mismatch (R ${r.qty} vs B ${b.qty})`;
      if (!levMatch) {
        if (diffMsg) diffMsg += "; ";
        diffMsg += `Lev mismatch (R ${r.lev}x vs B ${b.lev}x)`;
      }
    }

    if (diffMsg) {
      diffs.push(`⚠️ ${symbol} ${side}: ${diffMsg}`);
      log(`⚠️  ${symbol} ${side} → ${diffMsg} on ${acct.redisName}`, "WARN");
    }

    const leg: PairLegComparison = {
      symbol,
      side,
      qty: r.qty,
      lev: r.lev,
      redis: `${r.qty} x${r.lev}`,
      binance: `${b.qty} x${b.lev}`,
      diff: diffMsg || "MATCH",
    };
    const entry: { legs: PairLegComparison[]; similar?: SimilarInfo } = {
      legs: [leg],
    };

    const group = details.get(key) ?? [];
    if (group.length > 1) {
      entry.similar = {
        totalQty: group.reduce((s, x) => s + x.qty, 0),
        pairs: group,
      };
    }
    comparison[key] = entry;
  }

  /* 6️⃣  Summarise result ----------------------------------------------- */
  const discrepancies =
    diffs.length === 0
      ? `✅ All positions match perfectly for ${acct.redisName} 🎉`
      : diffs.length === 1
        ? diffs[0]
        : diffs;

  log(
    Array.isArray(discrepancies)
      ? `❗  Found ${discrepancies.length} discrepancies on ${acct.redisName}`
      : discrepancies,
    diffs.length ? "WARN" : "INFO",
  );
  return { account: accountId, discrepancies, comparison };
}

/* ------------------------------------------------------------------------ */
/**
 * Top-level entrypoint – handles `account` vs `all` fan-out.
 */
export async function handleComparePositions(
  user: {
    id: string;
    userName: string;
    email: string;
    imageUrl: string;
    firstName?: string;
    lastName?: string;
    role: string;
  },
  conversationId: string,
  args: CompareArgs & { all?: boolean },
  push?: (line: string) => void,
): Promise<string> {
  const hasAccount =
    typeof args.account === "string" && args.account.trim() !== "";
  const hasAll = args.all === true;

  if (hasAccount && hasAll) {
    const err =
      "❌ Specify exactly one of `account` or `all:true`, not both for compare positions.";
    throw new Error(err);
  }
  if (!hasAccount && !hasAll) {
    const err =
      "❌ You must specify either `account` or `all:true` for compare positions.";
    throw new Error(err);
  }

  if (hasAccount) {
    logWithLevel(
      `🚦 Starting comparison for account '${args.account}' …`,
      "INFO",
      push,
    );
    const resp = await compareSingleAccount(
      user,
      conversationId,
      args.account!.trim(),
      push,
    );
    logWithLevel(
      `✅ Single-account comparison finished for ${args.account}`,
      "INFO",
      push,
    );
    return JSON.stringify(resp);
  }

  logWithLevel("🚦 Starting comparison for ALL accounts …", "INFO", push);
  const accounts = await prisma.account.findMany({
    select: { redisName: true },
  });
  logWithLevel(
    `👥  Found ${accounts.length} accounts: [${accounts
      .map((a) => a.redisName)
      .join(", ")}]`,
    "INFO",
    push,
  );

  const results = await Promise.all(
    accounts.map((a) =>
      compareSingleAccount(user, conversationId, a.redisName, push),
    ),
  );
  return JSON.stringify(results);
}
