"use client";

import * as React from "react";

export type ModeLabel = "Unavailable" | "Read-Only" | "Read-Write";

export interface CanaryState {
  status: "idle" | "connecting" | "ready" | "reconnecting" | "ended";
  lastError?: { code?: string; message: string; at: number };
  lastReadyAt?: number;
  lastPongAt?: number;
  latencyMs?: number;
}

export interface ServiceStatus {
  internetOk: boolean;
  redisTcpOk: boolean;
  redisReadonly?: boolean; // legacy field (ignored by server now)
  mode: ModeLabel;
  stamp: number;

  // Rich fields
  redisCanary?: CanaryState;
  blocker?: "global" | "partial" | null;
  reasons?: string[];
}

type RawHealth = Partial<ServiceStatus>;

export function useServiceStatus(): {
  status: ServiceStatus | null;
  connected: boolean;
  loading: boolean;
} {
  const [status, setStatus] = React.useState<ServiceStatus | null>(null);
  const [connected, setConnected] = React.useState<boolean>(false);
  const [loading, setLoading] = React.useState<boolean>(true);

  React.useEffect(() => {
    if (typeof window === "undefined" || typeof EventSource === "undefined") {
      setConnected(false);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const es = new EventSource("/api/health/stream");

    es.onopen = () => {
      if (!cancelled) setConnected(true);
    };

    es.onerror = () => {
      if (!cancelled) setConnected(false);
    };

    const onHealth = (ev: MessageEvent) => {
      if (cancelled) return;
      try {
        const raw = JSON.parse(ev.data) as RawHealth;
        // Trust server’s mode and fields; don’t re-derive on client.
        const normalized: ServiceStatus = {
          internetOk: Boolean(raw.internetOk),
          redisTcpOk: Boolean(raw.redisTcpOk),
          mode: (raw.mode as ModeLabel) ?? "Unavailable",
          stamp:
            typeof raw.stamp === "number" && Number.isFinite(raw.stamp)
              ? raw.stamp
              : Date.now(),
          redisCanary: raw.redisCanary,
          blocker: raw.blocker ?? null,
          reasons: Array.isArray(raw.reasons) ? raw.reasons : [],
        };
        setStatus(normalized);
        setLoading(false);
      } catch {
        // ignore malformed
      }
    };

    es.addEventListener("health", onHealth);

    return () => {
      cancelled = true;
      es.removeEventListener("health", onHealth);
      es.close();
    };
  }, []);

  return { status, connected, loading };
}
