"use client";

import * as React from "react";
import { Monitor as MonitorIcon, Network, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStatusWS } from "./WatchdogWS";
import { useServiceStatus } from "./useServiceStatus";

type ChipState = "ok" | "warn" | "bad" | "unknown";
type ServiceStatus = { stamp?: number | null; monitorOnline?: boolean | null };

const STAMP_FMT = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "short",
  timeStyle: "medium",
  hour12: false,
  timeZone: "Asia/Manila",
});

const chipCls = (s: ChipState): string =>
  s === "ok"
    ? "bg-emerald-500/10 text-emerald-400 ring-emerald-500/20"
    : s === "warn"
      ? "bg-amber-500/10 text-amber-400 ring-amber-500/20"
      : s === "bad"
        ? "bg-red-500/10 text-red-400 ring-red-500/20"
        : "bg-zinc-700/30 text-zinc-300 ring-zinc-600/40";

export function MonitorBar(): React.JSX.Element {
  const { state: wsState, lastUpdateAt } = useStatusWS();
  const { status } = useServiceStatus() as { status: ServiceStatus | null };

  const monitorOnline: boolean | null =
    typeof status?.monitorOnline === "boolean" ? status.monitorOnline : null;

  const monState: ChipState =
    monitorOnline === true ? "ok" : monitorOnline === false ? "bad" : "unknown";
  const monTitle =
    monitorOnline === null ? "Unknown" : monitorOnline ? "Online" : "Offline";

  const wsChip: ChipState =
    wsState === "open" ? "ok" : wsState === "connecting" ? "warn" : "bad";

  const stamp: number | null = status?.stamp ?? lastUpdateAt ?? null;

  return (
    <div className="sticky top-0 z-10 rounded-xl border border-zinc-800/80 bg-zinc-900/80 p-3 backdrop-blur">
      <div className="flex flex-wrap items-center gap-3">
        <div
          className={cn(
            "inline-flex items-center gap-2 rounded-full px-3 py-1 text-[12px] ring-1",
            chipCls(monState),
          )}
          title={monTitle}
        >
          <span className="inline-flex h-4 w-4 items-center justify-center">
            <MonitorIcon className="h-4 w-4" />
          </span>
          <span className="font-medium">WATCHDOG MONITOR</span>
        </div>

        <div
          className={cn(
            "inline-flex items-center gap-2 rounded-full px-3 py-1 text-[12px] ring-1",
            chipCls(wsChip),
          )}
          title={`WebSocket is ${wsState}`}
        >
          <span className="inline-flex h-4 w-4 items-center justify-center">
            <Network className="h-4 w-4" />
          </span>
          <span className="font-medium">WS: {wsState.toUpperCase()}</span>
        </div>

        <div className="ml-auto inline-flex items-center gap-2 text-[12px] text-zinc-400">
          <Clock className="h-4 w-4" />
          <span suppressHydrationWarning>
            {stamp != null ? STAMP_FMT.format(stamp) : "—"}
          </span>
        </div>
      </div>
    </div>
  );
}
