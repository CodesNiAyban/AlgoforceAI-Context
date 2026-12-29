"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

/* ---------- Shared types ---------- */
export type Role = "system" | "user" | "assistant" | "watchdog";

export type InsertPayload = {
  text: string;
  auto?: boolean;
  role?: Role; // "system" | "user" | "assistant" | "watchdog"
};

export type ErrorInfo = {
  type?: string;
  accounts?: string[];
  severity?: "info" | "warn" | "error" | "crit";
  role?: "system" | "watchdog" | "assistant";
};

export type ErrorUpdate = {
  type: "error_update";
  status: boolean;
  errors: ErrorInfo[];
};
export type SeedMsg = { type: "seed"; text: string };
export type SnoozeUpdate = {
  type: "snooze_update";
  snoozed: boolean;
  until?: number | null;
};

export type SystemFeedLine = {
  type: "system";
  level: "info" | "warn" | "success" | "error" | string;
  text: string;
  ts: number; // ms epoch
  role?: "system" | "watchdog"; // NOTE: feed only renders these two roles
};

export type SystemFeedMsg = { kind: "system_feed"; lines: SystemFeedLine[] };
export type SystemFeedSnapshot = {
  type: "system_feed_snapshot";
  kind: "system_feed";
  lines: SystemFeedLine[];
};
export type ControlMsg = { type: "control"; action?: string };

type ConnState = "connecting" | "open" | "closed";

export type StatusSummary = {
  onlineOk: boolean;
  redisTcpOk: boolean;
  mode: "RW" | "RO";
};

export type StatusCtx = {
  state: ConnState;
  errors: ErrorInfo[];
  seed?: string;
  seedSeq: number;
  lastUpdateAt?: number;
  summary: StatusSummary;
  snoozed: boolean;
  snoozeUntil?: number | null;
  occupied: boolean;
  feed: SystemFeedLine[];
};

const Ctx = createContext<StatusCtx | null>(null);

/* ---------- helpers: strong typing for role + lines ---------- */
function roleOrWatchdog(val: unknown): "system" | "watchdog" {
  return val === "system" ? "system" : "watchdog";
}

function normalizeMs(n: number): number {
  const v = Number(n);
  return v < 10_000_000_000 ? Math.round(v * 1000) : v;
}

/** Coerce any inbound line-shaped object into an exact SystemFeedLine */
function toFeedLine(input: {
  level: string;
  text: string;
  ts: number;
  role?: unknown;
}): SystemFeedLine {
  return {
    type: "system",
    level: String(input.level),
    text: String(input.text),
    ts: Number(input.ts),
    role: roleOrWatchdog(input.role),
  };
}

/* ---------- keys / URL utilities ---------- */
export function keyFor(err: ErrorInfo): string {
  const type = (err.type ?? "ERROR").trim().toLowerCase();
  const accounts = (err.accounts ?? [])
    .filter(Boolean)
    .map((a) => a.toLowerCase())
    .sort()
    .join(",");
  return `${type}|${accounts}`;
}

const LAST_URL_KEY = "wdg.ws.last";

function wsCandidates(): string[] {
  const explicit = process.env.NEXT_PUBLIC_STATUS_WS_URL;
  const last =
    (typeof window !== "undefined" && localStorage.getItem(LAST_URL_KEY)) || "";
  if (explicit && /^wss?:\/\//i.test(explicit)) {
    const set = new Set([last, explicit].filter(Boolean));
    return Array.from(set);
  }
  const hostFromWindow =
    typeof window !== "undefined" ? window.location.hostname : "127.0.0.1";
  const hosts = new Set<string>([hostFromWindow, "127.0.0.1", "localhost"]);
  const port = process.env.NEXT_PUBLIC_STATUS_WS_PORT || "8000";
  const path = process.env.NEXT_PUBLIC_STATUS_WS_PATH || "/ws/status";
  const schemes = ["ws", "wss"];
  const out: string[] = [];
  if (last) out.push(last);
  for (const h of hosts)
    for (const s of schemes) out.push(`${s}://${h}:${port}${path}`);
  return Array.from(new Set(out.filter(Boolean)));
}

function httpBaseFromWs(wsUrl: string): string {
  try {
    const u = new URL(wsUrl);
    const scheme = u.protocol === "wss:" ? "https:" : "http:";
    return `${scheme}//${u.host}`;
  } catch {
    return "";
  }
}

function computeSummary(errors: ErrorInfo[]): {
  onlineOk: boolean;
  redisTcpOk: boolean;
  mode: "RW" | "RO";
} {
  let onlineOk = true;
  let redisTcpOk = true;
  let mode: "RW" | "RO" = "RW";
  for (const e of errors) {
    const t = (e.type || "").toLowerCase();
    if (
      t.includes("internet") ||
      t.includes("offline") ||
      t.includes("online:fail") ||
      t.includes("ssh redis") ||
      (t.includes("redis") &&
        (t.includes("disconnected") || t.includes("unreachable")))
    )
      onlineOk = false;
    if (
      (t.includes("redis") &&
        (t.includes("tcp") || t.includes("down") || t.includes("conn"))) ||
      t.includes("ssh redis")
    )
      redisTcpOk = false;
    if (
      t.includes("readonly") ||
      t.includes("ro-mode") ||
      t.includes("redis:ro") ||
      t.includes("read-only") ||
      t.includes("read only")
    )
      mode = "RO";
  }
  return { onlineOk, redisTcpOk, mode };
}

/* ---------- Client-side persistence queue ---------- */
type PersistLine = {
  level: string;
  text: string;
  ts: number;
  role?: "system" | "watchdog";
};

function useFeedPersister(): {
  enqueue: (lines: PersistLine[], opts?: { transient?: boolean }) => void;
  hydrate: () => Promise<PersistLine[]>;
  flushNow: () => Promise<void>;
} {
  const qRef = useRef<PersistLine[]>([]);
  const timerRef = useRef<number | null>(null);
  const inflightRef = useRef<boolean>(false);

  const flush = useCallback(async () => {
    if (inflightRef.current) return;
    const batch = qRef.current.splice(0, qRef.current.length);
    if (!batch.length) return;
    const payload = JSON.stringify({ lines: batch });

    if ("navigator" in window && "sendBeacon" in navigator) {
      const ok = navigator.sendBeacon(
        "/api/watchdog/system-feed",
        new Blob([payload], { type: "application/json" }),
      );
      if (ok) return;
    }
    inflightRef.current = true;
    try {
      const res = await fetch("/api/watchdog/system-feed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        cache: "no-store",
      });
      if (!res.ok) qRef.current.unshift(...batch);
    } catch {
      qRef.current.unshift(...batch);
    } finally {
      inflightRef.current = false;
    }
  }, []);

  const schedule = useCallback(() => {
    if (timerRef.current != null) return;
    timerRef.current = window.setTimeout(async () => {
      timerRef.current = null;
      await flush();
    }, 900);
  }, [flush]);

  const enqueue = useCallback(
    (lines: PersistLine[], opts?: { transient?: boolean }) => {
      if (!lines?.length || opts?.transient) return;
      qRef.current.push(...lines);
      schedule();
    },
    [schedule],
  );

  const flushNow = useCallback(async () => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    await flush();
  }, [flush]);

  const hydrate = useCallback(async (): Promise<PersistLine[]> => {
    try {
      const res = await fetch(`/api/watchdog/system-feed?limit=200`, {
        cache: "no-store",
      });
      if (!res.ok) return [];
      const j = (await res.json()) as { ok?: boolean; lines?: PersistLine[] };
      return Array.isArray(j?.lines) ? j.lines : [];
    } catch {
      return [];
    }
  }, []);

  return { enqueue, hydrate, flushNow };
}

/* ---------- Error log persister ---------- */
async function persistErrorSnapshot(errors: ErrorInfo[]): Promise<void> {
  // Dual-post:
  // 1) /error-logs → append immutable logs + heartbeat lifecycle
  // 2) /watchdog-errors → snapshot auto-resolve (resolve anything missing)
  const payload = JSON.stringify({ errors, ts: Date.now() });
  try {
    await Promise.all([
      fetch("/api/watchdog/error-logs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        cache: "no-store",
        credentials: "include",
      }),
      fetch("/api/watchdog/watchdog-errors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        cache: "no-store",
        credentials: "include",
      }),
    ]);
  } catch {
    // best-effort; non-fatal
  }
}

/* ---------- Provider ---------- */
type NoArgFn = () => void;
type ReconnectFn = (reason: string) => void;

export function WatchdogWSProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ConnState>("connecting");
  const [errors, setErrors] = useState<ErrorInfo[]>([]);
  const [seed, setSeed] = useState<string | undefined>();
  const [seedSeq, setSeedSeq] = useState(0);
  const [lastUpdateAt, setLastUpdateAt] = useState<number | undefined>();
  const [snoozed, setSnoozed] = useState(false);
  const [snoozeUntil, setSnoozeUntil] = useState<number | null>(null);
  const [occupied, setOccupied] = useState(false);
  const [feed, setFeed] = useState<SystemFeedLine[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const occupancyPollTimerRef = useRef<number | null>(null);
  const backoffRef = useRef<number>(1000);
  const candidatesRef = useRef<string[]>(wsCandidates());
  const candidateIdxRef = useRef<number>(0);
  const lastTriedUrlRef = useRef<string>("");

  const connectWSRef = useRef<NoArgFn>(() => {});
  const scheduleReconnectRef = useRef<ReconnectFn>(() => {});
  const startOccupancyPollRef = useRef<NoArgFn>(() => {});
  const stopOccupancyPollRef = useRef<NoArgFn>(() => {});

  const { enqueue: enqueuePersist, hydrate, flushNow } = useFeedPersister();

  const pushFeed = useCallback(
    (level: SystemFeedLine["level"], text: string) => {
      const line = toFeedLine({
        level: String(level),
        text,
        ts: Date.now(),
        role: "system",
      });
      setFeed((cur) => {
        const next = [...cur, line];
        if (next.length > 200) next.splice(0, next.length - 200);
        return next;
      });
      enqueuePersist([
        { level: String(level), text, ts: line.ts, role: line.role },
      ]);
    },
    [enqueuePersist],
  );

  const startHeartbeat = useCallback(() => {
    if (pingTimerRef.current) return;
    pingTimerRef.current = window.setInterval(() => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping", ts: Date.now() }));
      }
    }, 25_000);
  }, []);

  type WSMessage =
    | ErrorUpdate
    | SeedMsg
    | SnoozeUpdate
    | SystemFeedMsg
    | SystemFeedSnapshot
    | ControlMsg
    | { type: string; [k: string]: unknown }
    | { kind: string; [k: string]: unknown };

  const onMessage = useCallback(
    (e: MessageEvent<string>) => {
      try {
        const data: WSMessage = JSON.parse(e.data);

        if ("type" in data && data.type === "control") {
          const action = String((data as ControlMsg).action || "");
          if (action === "focus") {
            try {
              window.focus();
              if (
                document.visibilityState !== "visible" &&
                "Notification" in window
              ) {
                if (Notification.permission === "granted") {
                  new Notification("Watchdog alert", {
                    body: "New error detected. Bringing tab to front.",
                  });
                } else if (Notification.permission === "default") {
                  void Notification.requestPermission();
                }
              }
            } catch {}
          }
          return;
        }

        if (
          "type" in data &&
          data.type === "system_feed_snapshot" &&
          "lines" in data
        ) {
          const m = data as SystemFeedSnapshot;
          if (Array.isArray(m.lines) && m.lines.length) {
            const coerced = m.lines.map((ln) =>
              toFeedLine({
                level: ln.level,
                text: ln.text,
                ts: normalizeMs(ln.ts),
                role: ln.role,
              }),
            );
            setFeed((cur) => {
              const combined = [...cur, ...coerced];
              if (combined.length > 200)
                combined.splice(0, combined.length - 200);
              return combined;
            });
          }
          return;
        }

        if ("kind" in data && data.kind === "system_feed" && "lines" in data) {
          const m = data as SystemFeedMsg;
          if (Array.isArray(m.lines) && m.lines.length) {
            const normalized = m.lines.map((ln) =>
              toFeedLine({
                level: ln.level,
                text: ln.text,
                ts: normalizeMs(ln.ts),
                role: ln.role,
              }),
            );
            setFeed((cur) => {
              const next = [...cur, ...normalized];
              if (next.length > 200) next.splice(0, next.length - 200);
              return next;
            });
            // Persist with narrowed role
            enqueuePersist(
              normalized.map((n) => ({
                level: String(n.level),
                text: n.text,
                ts: n.ts,
                role: n.role,
              })),
              { transient: false },
            );
          }
          return;
        }

        if ("type" in data && data.type === "seed") {
          setSeed((data as SeedMsg).text);
          setSeedSeq((s) => s + 1);
          return;
        }

        if ("type" in data && data.type === "error_update") {
          const incoming = (data as ErrorUpdate).errors || [];
          setErrors(incoming);
          setLastUpdateAt(Date.now());
          void persistErrorSnapshot(incoming);
          return;
        }

        if ("type" in data && data.type === "snooze_update") {
          const d = data as SnoozeUpdate;
          setSnoozed(Boolean(d.snoozed));
          setSnoozeUntil(d.until ?? null);
          return;
        }
      } catch {
        // ignore bad payloads
      }
    },
    [enqueuePersist],
  );

  /* ---------- Occupancy polling (only after 1008) ---------- */
  const startOccupancyPoll = useCallback(() => {
    if (occupancyPollTimerRef.current) return;
    const base = httpBaseFromWs(lastTriedUrlRef.current);
    if (!base) {
      const first = candidatesRef.current[0] || "";
      lastTriedUrlRef.current = first;
    }
    const pollBase = httpBaseFromWs(lastTriedUrlRef.current);
    if (!pollBase) return;

    pushFeed(
      "info",
      `Waiting for slot: polling ${pollBase}/alive to detect availability…`,
    );

    occupancyPollTimerRef.current = window.setInterval(async () => {
      try {
        const ctl = new AbortController();
        const t = window.setTimeout(() => ctl.abort(), 1500);
        const res = await fetch(`${pollBase}/alive`, {
          method: "GET",
          cache: "no-store",
          signal: ctl.signal,
        });
        window.clearTimeout(t);
        if (!res.ok) return;
        const j = (await res.json()) as { ok?: boolean; clients?: number };
        const clients = Number.isFinite(j.clients)
          ? (j.clients as number)
          : NaN;
        if (j.ok && Number.isFinite(clients) && clients <= 0) {
          pushFeed("info", "Server slot is free. Reconnecting now…");
          backoffRef.current = 1000;
          stopOccupancyPollRef.current();
          setOccupied(false);
          connectWSRef.current();
        }
      } catch {}
    }, 4000);
  }, [pushFeed]);

  const stopOccupancyPoll = useCallback(() => {
    if (occupancyPollTimerRef.current) {
      window.clearInterval(occupancyPollTimerRef.current);
      occupancyPollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    startOccupancyPollRef.current = startOccupancyPoll;
    stopOccupancyPollRef.current = stopOccupancyPoll;
  }, [startOccupancyPoll, stopOccupancyPoll]);

  /* ---------- Reconnect strategy ---------- */
  const scheduleReconnect = useCallback<ReconnectFn>(
    (reason: string) => {
      const delay = backoffRef.current;
      const candidates = candidatesRef.current;
      candidateIdxRef.current =
        candidates.length > 0
          ? (candidateIdxRef.current + 1) % candidates.length
          : 0;

      pushFeed(
        "warn",
        `${reason}. Reconnecting in ~${Math.round(delay / 1000)}s…`,
      );
      reconnectTimerRef.current = window.setTimeout(() => {
        backoffRef.current = Math.min(backoffRef.current * 2, 30_000);
        pushFeed("info", "Reconnecting…");
        connectWSRef.current();
      }, delay);
    },
    [pushFeed],
  );

  useEffect(() => {
    scheduleReconnectRef.current = scheduleReconnect;
  }, [scheduleReconnect]);

  /* ---------- Connect ---------- */
  const connectWS = useCallback(() => {
    setOccupied(false);
    try {
      wsRef.current?.close();
    } catch {}
    wsRef.current = null;

    if (!occupancyPollTimerRef.current) {
      // do not clear occupancy poll timer when actively waiting for slot
      if (pingTimerRef.current) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    }

    setState("connecting");

    if (!candidatesRef.current.length) {
      candidatesRef.current = wsCandidates();
    }
    const idx =
      candidatesRef.current.length > 0
        ? candidateIdxRef.current % candidatesRef.current.length
        : 0;
    const url = candidatesRef.current[idx] || wsCandidates()[0] || "";
    if (!url) {
      pushFeed("error", "No WebSocket URL candidates available.");
      return;
    }

    lastTriedUrlRef.current = url;
    const base = httpBaseFromWs(url);
    pushFeed(
      "info",
      `Connecting to the watchdog websocket... (trying ${base || url})`,
    );

    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      setState("open");
      backoffRef.current = 1000;
      candidateIdxRef.current = idx;
      try {
        localStorage.setItem(LAST_URL_KEY, url);
      } catch {}
      pushFeed("success", `Watchdog server connection success.`);
      stopOccupancyPollRef.current();
      try {
        ws.send(
          JSON.stringify({ type: "client_hello", app: "watchdog", version: 1 }),
        );
      } catch {}
      startHeartbeat();
    };

    ws.onmessage = onMessage;
    ws.onerror = () => {};
    ws.onclose = (ev: CloseEvent) => {
      setState("closed");
      if (ev.code === 1008) {
        setOccupied(true);
        pushFeed(
          "warn",
          `Disconnected (policy 1008: occupied). Another session is active.`,
        );
        const base2 = httpBaseFromWs(lastTriedUrlRef.current);
        if (base2) startOccupancyPollRef.current();
        return;
      }
      if (pingTimerRef.current) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      scheduleReconnectRef.current(`Disconnected (code ${ev.code})`);
    };
  }, [onMessage, pushFeed, startHeartbeat]);

  useEffect(() => {
    connectWSRef.current = connectWS;
  }, [connectWS]);

  // First mount: hydrate, then connect WS
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const lines = await hydrate();
      if (!cancelled && lines.length) {
        const safe = lines.map((l) =>
          toFeedLine({ level: l.level, text: l.text, ts: l.ts, role: l.role }),
        );
        setFeed(safe);
      }
      connectWSRef.current();
    })();

    const onBeforeUnload = () => {
      void flushNow();
      try {
        wsRef.current?.close();
      } catch {}
      wsRef.current = null;
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      cancelled = true;
      window.removeEventListener("beforeunload", onBeforeUnload);
      try {
        wsRef.current?.close();
      } catch {}
      wsRef.current = null;
    };
  }, [hydrate, flushNow]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && occupied) {
        if (!occupancyPollTimerRef.current) startOccupancyPollRef.current();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [occupied]);

  const summary = useMemo(() => computeSummary(errors), [errors]);

  const value: StatusCtx = useMemo(
    () => ({
      state,
      errors,
      seed,
      seedSeq,
      lastUpdateAt,
      summary,
      snoozed,
      snoozeUntil,
      occupied,
      feed,
    }),
    [
      state,
      errors,
      seed,
      seedSeq,
      lastUpdateAt,
      summary,
      snoozed,
      snoozeUntil,
      occupied,
      feed,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStatusWS(): StatusCtx {
  const ctx = useContext(Ctx);
  if (!ctx)
    throw new Error("useStatusWS must be used within <WatchdogWSProvider>");
  return ctx;
}
