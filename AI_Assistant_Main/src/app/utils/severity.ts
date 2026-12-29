// app/watchdog/components/severity.ts

import { ErrorInfo } from "../watchdog/components/WatchdogWS";

/** UI severity buckets used across bell + system feed */
export type Sev = "severe" | "error" | "warn" | "info";
export type SevNum = 1 | 2 | 3 | 4; // info=1, warn=2, error=3, severe=4

const norm = (s?: string) => (s ?? "").trim().toLowerCase();

export const isInternetType = (t: string) => {
  const x = norm(t);
  return (
    x.includes("internet") &&
    (x.includes("offline") || x.includes("down") || x.includes("connection"))
  );
};

export const isRedisSshType = (t: string) => {
  const x = norm(t);
  return (
    x.includes("ssh redis") ||
    x.includes("redis offline") ||
    (x.includes("redis") &&
      (x.includes("disconnected") ||
        x.includes("unreachable") ||
        x.includes("tcp")))
  );
};

export const isBinanceType = (t: string) => {
  const x = norm(t);
  return (
    x.includes("binance") &&
    (x.includes("http") || x.includes("unavailable") || x.includes("down"))
  );
};

export const isReadonlyType = (t: string) => {
  const x = norm(t);
  return (
    x.includes("readonly") ||
    x.includes("read-only") ||
    x.includes("read only") ||
    x.includes("redis:readonly") ||
    x.includes("redis readonly") ||
    x.includes("redis:ro")
  );
};

/** Classification for error.type (authoritative for bell/grid) */
export function classifyFromType(t?: string): Sev {
  const s = norm(t);
  if (!s) return "error";
  if (isInternetType(s) || isRedisSshType(s) || isBinanceType(s))
    return "severe";
  if (isReadonlyType(s)) return "warn";
  return "error";
}

/** base => info|warn|error derived from the sender's level */
function baseFromLevel(level?: string): Exclude<Sev, "severe"> {
  const lv = norm(level);
  if (lv.includes("warn")) return "warn";
  if (lv.includes("error") || lv.includes("crit") || lv.includes("fail"))
    return "error";
  // treat "success" and unknown as info
  return "info";
}

/** connection progress/success lines that should be INFO, not ERROR */
function looksSuccessOrProgress(t: string): boolean {
  const hasPositive =
    t.includes("connected") ||
    t.includes("connecting") ||
    t.includes("reconnecting") ||
    t.includes("connection established") ||
    t.includes("trying ");

  const hasNegative =
    t.includes("error") ||
    t.includes("failed") ||
    t.includes("timeout") ||
    t.includes("timed out") ||
    t.includes("refused") ||
    t.includes("unavailable") ||
    t.includes("offline") ||
    t.includes("down");

  return hasPositive && !hasNegative;
}

/** Classification for free-text (system feed lines) using BOTH level + text */
export function classifyFeed(level: string | undefined, text: string): Sev {
  const t = norm(text);

  // explicit clears
  if (t.startsWith("resolved") || t.startsWith("cleared")) return "info";

  // connection progress/success → info
  if (looksSuccessOrProgress(t)) return "info";

  // escalations
  if (isInternetType(t) || isRedisSshType(t) || isBinanceType(t))
    return "severe";
  if (isReadonlyType(t)) return "warn";

  // otherwise respect the sender level
  return baseFromLevel(level);
}

export const toSevNum = (sev: Sev): SevNum =>
  sev === "severe" ? 4 : sev === "error" ? 3 : sev === "warn" ? 2 : 1;

export function severityOfError(e: ErrorInfo): SevNum {
  const base = classifyFromType(e.type);
  if (base === "error") {
    const s = norm(e.severity);
    if (s === "crit") return 4;
    if (s === "warn") return 2;
  }
  return toSevNum(base);
}
