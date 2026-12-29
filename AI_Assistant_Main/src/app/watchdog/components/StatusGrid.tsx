"use client";

import { cn } from "@/lib/utils";
import { Globe, Network, Shield, Clock } from "lucide-react";
import {
  keyFor,
  useStatusWS,
  type ErrorInfo,
} from "@/app/watchdog/components/WatchdogWS";
import { useServiceStatus } from "./useServiceStatus";
import { useMemo } from "react";

export type Account = {
  id: string;
  title: string;
  leverage: string;
  aws: string;
  // New: all known names for matching, e.g. ["af2", "algoforce2 l3"]
  aliases?: string[];
};

type Tri = boolean | null;

const STAMP_FMT = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "short",
  timeStyle: "medium",
  hour12: false,
  timeZone: "Asia/Manila",
});

function matchAcct(acct: Account, e: ErrorInfo): boolean {
  const errAccounts = (e.accounts ?? [])
    .filter(Boolean)
    .map((x) => (x || "").toString().toLowerCase().trim());

  if (!errAccounts.length) return false;

  const aliasSet = new Set<string>();

  // Canonical id (e.g. "af2")
  if (acct.id) aliasSet.add(acct.id.toLowerCase().trim());

  // Title (e.g. "algoforce2 L3")
  if (acct.title) aliasSet.add(acct.title.toLowerCase().trim());

  // Explicit aliases (redisName, binanceName, dbName, id, etc.)
  for (const a of acct.aliases ?? []) {
    if (a) aliasSet.add(a.toLowerCase().trim());
  }

  return errAccounts.some((name) => aliasSet.has(name));
}

function hasType(errors: ErrorInfo[], test: (t: string) => boolean): boolean {
  for (const e of errors) {
    const t = (e.type ?? "").toLowerCase();
    if (test(t)) return true;
  }
  return false;
}

function computeAccountState(
  errors: ErrorInfo[],
  acct: Account,
  wsState: string,
): { awsOk: Tri; positionsOk: Tri; leverageOk: Tri } {
  const wsOpen = wsState === "open";
  if (!wsOpen) return { awsOk: null, positionsOk: null, leverageOk: null };

  let awsOk: Tri = true;
  let positionsOk: Tri = true;
  let leverageOk: Tri = true;

  // De-dup by the same key used elsewhere
  const seen = new Set<string>();
  for (const e of errors) {
    const k = keyFor(e);
    if (seen.has(k)) continue;
    seen.add(k);

    const t = (e.type || "").toLowerCase();
    const scoped = matchAcct(acct, e);
    if (!scoped) continue;

    if (
      t.includes("aws") ||
      t.includes("server") ||
      t.startsWith("l1") ||
      t.startsWith("l2") ||
      t.startsWith("l3")
    ) {
      awsOk = false;
    }
    if (
      t.includes("positions") ||
      t.includes("mismatch") ||
      t.includes("discrepancy")
    ) {
      positionsOk = false;
    }
    if (t.includes("leverage") || t.includes("risk")) {
      leverageOk = false;
    }
  }
  return { awsOk, positionsOk, leverageOk };
}

/* UI bits */
type ChipState = "ok" | "error" | "loading";
type StatusChip = { icon: React.ReactNode; label: string; state: ChipState };

function StatusBar({
  items,
  stamp,
}: {
  items: StatusChip[];
  stamp: number | null;
}) {
  const formattedStamp = stamp != null ? STAMP_FMT.format(stamp) : "—";
  return (
    <div className="sticky top-0 z-10 rounded-xl border border-zinc-800/80 bg-zinc-900/80 p-3 backdrop-blur">
      <div className="flex flex-wrap items-center gap-3">
        {items.map((s, i) => {
          const cls =
            s.state === "ok"
              ? "bg-emerald-500/10 text-emerald-400 ring-emerald-500/20"
              : s.state === "error"
                ? "bg-red-500/10 text-red-400 ring-red-500/20"
                : "bg-amber-500/10 text-amber-300 ring-amber-500/20";
          return (
            <div
              key={i}
              className={cn(
                "inline-flex items-center gap-2 rounded-full px-3 py-1 text-[12px] ring-1",
                cls,
              )}
            >
              <span className="inline-flex h-4 w-4 items-center justify-center">
                {s.icon}
              </span>
              <span className="font-medium">{s.label}</span>
            </div>
          );
        })}
        <div className="ml-auto inline-flex items-center gap-2 text-[12px] text-zinc-400">
          <Clock className="h-4 w-4" />
          <span suppressHydrationWarning>{formattedStamp}</span>
        </div>
      </div>
    </div>
  );
}

function bulletClass(v: Tri): string {
  if (v === true) return "bg-emerald-400";
  if (v === false) return "bg-red-500";
  return "bg-amber-400";
}
function textClass(v: Tri): string {
  if (v === true) return "text-emerald-400";
  if (v === false) return "text-red-400";
  return "text-amber-300";
}
function labelFor(v: Tri): string {
  if (v === true) return "OK";
  if (v === false) return "ERROR";
  return "UNAVAILABLE";
}

function AccountCard({
  title,
  leverage,
  awsOk = true,
  positionsOk = true,
  leverageOk = true,
  aws = "—",
}: {
  title: string;
  leverage: string;
  awsOk?: Tri;
  positionsOk?: Tri;
  leverageOk?: Tri;
  aws: string;
  ts?: number | null;
}) {
  const Bullet: React.FC<{ v: Tri | boolean }> = ({ v }) => (
    <span
      className={cn("inline-block h-2 w-2 rounded-full", bulletClass(v as Tri))}
    />
  );
  const Status: React.FC<{ v: Tri | boolean }> = ({ v }) => (
    <span className={textClass(v as Tri)}>{labelFor(v as Tri)}</span>
  );

  return (
    <div className="min-h-[140px] w-full rounded-2xl border border-zinc-800/80 bg-zinc-900/70 p-4 text-[13px] shadow-sm">
      <div className="mb-2 text-[15px] font-semibold tracking-wide">
        {title} <span className="text-zinc-400">({leverage})</span>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <span className="text-zinc-400">AWS:</span>
          <span className="text-zinc-300">{aws}</span>
          <Bullet v={awsOk} />
          <Status v={awsOk} />
        </div>

        <div className="flex items-center gap-2">
          <span className="text-zinc-400">POSITIONS:</span>
          <Bullet v={positionsOk} />
          <Status v={positionsOk} />
        </div>

        <div className="flex items-center gap-2">
          <span className="text-zinc-400">LEVERAGE:</span>
          <Bullet v={leverageOk} />
          <Status v={leverageOk} />
        </div>
      </div>
    </div>
  );
}

function SkeletonCard() {
  return (
    <div className="min-h-[140px] w-full rounded-2xl border border-zinc-800/80 bg-zinc-900/70 p-4 shadow-sm">
      <div className="mb-3 h-5 w-2/3 animate-pulse rounded bg-zinc-700/40" />
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <div className="h-4 w-12 animate-pulse rounded bg-zinc-700/40" />
          <div className="h-4 w-24 animate-pulse rounded bg-zinc-700/40" />
          <div className="ml-2 h-2 w-2 animate-pulse rounded-full bg-zinc-700/60" />
          <div className="h-4 w-16 animate-pulse rounded bg-zinc-700/40" />
        </div>
        <div className="flex items-center gap-2">
          <div className="h-4 w-20 animate-pulse rounded bg-zinc-700/40" />
          <div className="ml-2 h-2 w-2 animate-pulse rounded-full bg-zinc-700/60" />
          <div className="h-4 w-16 animate-pulse rounded bg-zinc-700/40" />
        </div>
        <div className="flex items-center gap-2">
          <div className="h-4 w-20 animate-pulse rounded bg-zinc-700/40" />
          <div className="ml-2 h-2 w-2 animate-pulse rounded-full bg-zinc-700/60" />
          <div className="h-4 w-16 animate-pulse rounded bg-zinc-700/40" />
        </div>
      </div>
    </div>
  );
}

/* Component */
export function StatusGrid({ accounts }: { accounts: Account[] }) {
  const { errors, state: wsState } = useStatusWS();
  const { status, connected } = useServiceStatus();

  // Readiness gates
  const sseReady = connected && !!status; // authoritative channel
  const wsReady = wsState === "open"; // fallback channel
  const loading = !sseReady && !wsReady;

  // INTERNET
  const internetDownBySSE = sseReady ? status!.internetOk === false : null;
  const internetDownByErrors =
    internetDownBySSE == null
      ? hasType(
          errors,
          (t) =>
            t.includes("internet") &&
            (t.includes("offline") ||
              t.includes("down") ||
              t.includes("connection")),
        )
      : false;
  const internetDown = internetDownBySSE ?? internetDownByErrors;
  const internetOk = !(internetDown === true);

  // REDIS / SSH — do not derive from internet anymore; clear when backend clears
  const redisDownBySSE = sseReady ? status!.redisTcpOk === false : null;
  const redisDownByErrors =
    redisDownBySSE == null
      ? hasType(
          errors,
          (t) =>
            t.includes("ssh redis") ||
            t.includes("redis offline") ||
            (t.includes("redis") &&
              (t.includes("disconnected") ||
                t.includes("unreachable") ||
                t.includes("tcp"))),
        )
      : false;
  const redisOk = sseReady ? status!.redisTcpOk : !redisDownByErrors;

  // MODE chip
  const modeLabel: "Unavailable" | "Read-Only" | "Read-Write" = (() => {
    if (sseReady) {
      if (internetDown || !status!.redisTcpOk) return "Unavailable";
      return status!.redisReadonly ? "Read-Only" : "Read-Write";
    }
    // WS-only heuristic
    if (internetDown || !redisOk) return "Unavailable";
    const isRO = hasType(
      errors,
      (t) =>
        t.includes("readonly") ||
        t.includes("read-only") ||
        t.includes("read only"),
    );
    return isRO ? "Read-Only" : "Read-Write";
  })();

  const chips: StatusChip[] = useMemo(() => {
    if (loading) {
      return [
        {
          icon: <Globe className="h-4 w-4" />,
          label: "INTERNET: FETCHING…",
          state: "loading",
        },
        {
          icon: <Network className="h-4 w-4" />,
          label: "Redis SSH: FETCHING…",
          state: "loading",
        },
        {
          icon: <Shield className="h-4 w-4" />,
          label: "SSH MODE: FETCHING…",
          state: "loading",
        },
      ];
    }
    return [
      {
        icon: <Globe className="h-4 w-4" />,
        label: `INTERNET: ${internetOk ? "OK" : "OFFLINE"}`,

        state: internetOk ? "ok" : "error",
      },
      {
        icon: <Network className="h-4 w-4" />,
        label: redisOk ? "Redis SSH: OK" : "Redis SSH: ERROR",
        state: redisOk ? "ok" : "error",
      },
      {
        icon: <Shield className="h-4 w-4" />,
        label: `SSH MODE: ${modeLabel}`,
        state:
          modeLabel === "Read-Write"
            ? "ok"
            : modeLabel === "Unavailable"
              ? "error"
              : "loading",
      },
    ];
  }, [loading, internetOk, redisOk, modeLabel]);

  const stamp: number | null = sseReady ? (status!.stamp ?? null) : null;
  const few = accounts.length <= 3;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <StatusBar items={chips} stamp={stamp} />
      <div className="mt-3 h-2" />
      <div
        className={cn(
          "grid flex-1 content-start gap-3 overflow-y-auto pr-1",
          few
            ? "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3"
            : "[grid-template-columns:repeat(auto-fit,minmax(var(--card-min),1fr))] [--card-min:240px] sm:[--card-min:260px] lg:[--card-min:280px]",
        )}
      >
        {loading
          ? (accounts.length ? accounts : Array.from({ length: 3 })).map(
              (_, i) => <SkeletonCard key={`sk-${i}`} />,
            )
          : accounts.map((acct, index) => {
              const s = computeAccountState(errors, acct, wsState);

              // Force UNAVAILABLE for all accounts when a blocker is active.
              const blockerActive = sseReady
                ? internetDown === true || redisOk === false
                : internetDown || redisOk === false;

              const awsOk = blockerActive ? null : s.awsOk;
              const positionsOk = blockerActive ? null : s.positionsOk;
              const leverageOk = blockerActive ? null : s.leverageOk;

              // NOTE: composite key to avoid duplicate React keys when acct.id repeats
              const reactKey = `${acct.id}-${index}`;

              return (
                <AccountCard
                  key={reactKey}
                  title={acct.title}
                  leverage={acct.leverage}
                  aws={acct.aws}
                  awsOk={awsOk}
                  positionsOk={positionsOk}
                  leverageOk={leverageOk}
                  ts={null}
                />
              );
            })}
      </div>
    </div>
  );
}
