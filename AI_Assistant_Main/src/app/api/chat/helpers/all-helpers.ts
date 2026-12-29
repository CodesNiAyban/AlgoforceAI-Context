import {
  PairEntry
} from "../types";

/* ───────── errors ───────── */
class ValidationError extends Error {}

/* ───────── formatting helpers (all) ───────── */
export const fmtUsd = (n: number) =>
  `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`;
export const fmtPct = (n: number) => `${n.toFixed(2)} %`;
export const buildNetPnl = (usd?: number, size?: number) =>
  usd === undefined || size === undefined || size === 0
    ? "NA"
    : `${fmtUsd(usd)} (${fmtPct((usd / size) * 100)})`;


/* ───────── safe accessors (manual & redis) ───────── */
export function numField(e: PairEntry, key: string): number | undefined {
  const rec = e as unknown as Record<string, unknown>;
  const v = rec[key];
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}
export function setField(e: PairEntry, key: string, value: unknown): void {
  (e as unknown as Record<string, unknown>)[key] = value;
}

/* ───────── quantization (round → if zero/min then ceil; clamp) (manual & redis) ───────── */
export function ceilToStep(value: number, step: number): number {
  if (step <= 0) return value;
  const units = Math.ceil(value / step);
  return units * step;
}

/* ───────── symbol normalization ───────── */
const normalizeSymbolRedis = (s: string): string =>
  s
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/(?<!USDT)$/, "USDT");
const normalizeSymbolManual = (s: string) =>
  s
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/(?<!USDT)$/, "USDT");

export const normalizePairFromLegs = (mode: string, a: string, b: string) =>
  mode === "manual" ? `${normalizeSymbolManual(a)}_${normalizeSymbolManual(b)}` :
                      `${normalizeSymbolRedis(a)}_${normalizeSymbolRedis(b)}`;
export const isLegacyKey = (s: string) => /^pair_\d+$/i.test(s.trim());

/* ───────── external read shapes ───────── */
export type TickerLike = { symbol: string; lastPrice: string };

/* ───────── infer canonical pair from entry ───────── */
export function inferNormPairFromEntry(mode: string, e: PairEntry): string | null {
  const rec = e as unknown as Record<string, unknown>;
  const p = rec["pair"];
  if (typeof p === "string" && p.includes("_")) {
    const [a, b] = p.split("_");
    if (a && b) return normalizePairFromLegs(mode, a, b);
  }
  const s1 =
    (rec["symbol1"] as string | undefined) ??
    (rec["sym1"] as string | undefined) ??
    (rec["base1"] as string | undefined) ??
    (rec["leg1"] as string | undefined) ??
    (rec["symbolA"] as string | undefined);
  const s2 =
    (rec["symbol2"] as string | undefined) ??
    (rec["sym2"] as string | undefined) ??
    (rec["base2"] as string | undefined) ??
    (rec["leg2"] as string | undefined) ??
    (rec["symbolB"] as string | undefined);

  if (typeof s1 === "string" && typeof s2 === "string") {
    return normalizePairFromLegs(mode, s1, s2);
  }
  return null;
}
export function resolvePairFromSnapshot(
  mode: string,
  snapshotRaw: string,
  pairArg: string,
): {
  entry: PairEntry;
  loadedKey: string;
  normPair: string;
  legs: [string, string];
  baseSyms: [string, string];
} {
  const map = JSON.parse(snapshotRaw) as Record<string, PairEntry>;
  const arg = pairArg.trim();

  if (isLegacyKey(arg)) {
    const legacyKey = Object.keys(map).find(
      (k) => k.toLowerCase() === arg.toLowerCase(),
    );
    if (!legacyKey) throw new ValidationError("Pair not found in Redis");
    const entry = map[legacyKey];
    const inferred = inferNormPairFromEntry(mode, entry);
    if (!inferred)
      throw new ValidationError("Legacy entry found but missing pair/symbols");
    const [l0, l1] = inferred.split("_") as [string, string];
    return {
      entry,
      loadedKey: legacyKey,
      normPair: inferred,
      legs: [l0, l1],
      baseSyms: [l0.replace(/USDT$/, ""), l1.replace(/USDT$/, "")],
    };
  }

  const parts = mode === "manual" ? arg.split(/[_ ]/).map(normalizeSymbolManual):
                                    arg.split(/[_ ]/).map(normalizeSymbolRedis);
  if (parts.length !== 2)
    throw new ValidationError("pair must have TWO symbols");
  const normPair = `${parts[0]}_${parts[1]}`;

  if (map[normPair]) {
    return {
      entry: map[normPair],
      loadedKey: normPair,
      normPair,
      legs: [parts[0], parts[1]],
      baseSyms: [parts[0].replace(/USDT$/, ""), parts[1].replace(/USDT$/, "")],
    };
  }

  for (const [k, v] of Object.entries(map)) {
    const inferred = inferNormPairFromEntry(mode, v);
    if (inferred === normPair) {
      return {
        entry: v,
        loadedKey: k,
        normPair,
        legs: [parts[0], parts[1]],
        baseSyms: [
          parts[0].replace(/USDT$/, ""),
          parts[1].replace(/USDT$/, ""),
        ],
      };
    }
  }
  throw new ValidationError("Pair not found in Redis");
}