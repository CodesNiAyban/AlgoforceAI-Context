// src/app/actions/checkServiceStatus.ts
"use server";

import { createConnection, Socket } from "node:net";
import { createClient } from "redis";

const TIMEOUT_MS = 5_000;

/* ──────────────────────────────────────────────────────────────────── */
/*  Env helpers: primary/fallback between 6381 and 6381 (no URL)       */
/* ──────────────────────────────────────────────────────────────────── */

function parseRedisEnv(): {
  host: string;
  primaryPort: number;
  fallbackPort: number;
  primaryUrl: string;
  fallbackUrl: string;
} {
  const host = process.env.REDIS_HOST?.trim() || "localhost";
  const primaryPort = Number(process.env.REDIS_PORT ?? 6381);
  const fallbackPort = primaryPort === 6381 ? 6381 : 6381;

  return {
    host,
    primaryPort,
    fallbackPort,
    primaryUrl: `redis://${host}:${primaryPort}`,
    fallbackUrl: `redis://${host}:${fallbackPort}`,
  };
}

/* ──────────────────────────────────────────────────────────────────── */
/*  Internet reachability                                              */
/* ──────────────────────────────────────────────────────────────────── */

export async function checkBinanceStatus(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  timer.unref?.();
  try {
    const res = await fetch("https://api.binance.com/api/v3/ping", {
      method: "GET",
      cache: "no-store",
      next: { revalidate: 0 },
      signal: controller.signal,
      headers: { accept: "*/*" },
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/* ──────────────────────────────────────────────────────────────────── */
/*  Bare TCP reachability to Redis (primary OR fallback)               */
/* ──────────────────────────────────────────────────────────────────── */

function tcpCheck(host: string, port: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const socket: Socket = createConnection({ host, port });
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      if (!socket.destroyed) socket.destroy();
      resolve(ok);
    };

    const timer = setTimeout(() => finish(false), TIMEOUT_MS);
    timer.unref?.();

    socket.setNoDelay(true);
    socket.once("connect", () => {
      clearTimeout(timer);
      finish(true);
    });
    socket.once("error", () => {
      clearTimeout(timer);
      finish(false);
    });
    socket.once("close", () => {
      clearTimeout(timer);
      finish(settled ? true : false);
    });
  });
}

async function tcpReachable(): Promise<boolean> {
  const { host, primaryPort, fallbackPort } = parseRedisEnv();
  const primary = await tcpCheck(host, primaryPort);
  if (primary) return true;
  return tcpCheck(host, fallbackPort);
}

/* ──────────────────────────────────────────────────────────────────── */
/*  Read-only probe with short-lived client (primary → fallback)       */
/* ──────────────────────────────────────────────────────────────────── */

async function probeReadonly(): Promise<boolean> {
  const { primaryUrl, fallbackUrl } = parseRedisEnv();

  const tryUrl = async (url: string): Promise<"ro" | "rw" | "fail"> => {
    const client = createClient({
      url,
      disableOfflineQueue: true,
      socket: {
        reconnectStrategy: () => 0,
        keepAlive: true,
        keepAliveInitialDelay: 10_000,
        noDelay: true,
      },
    });
    try {
      await client.connect();
      const tmpKey = `_health:writetest:${process.pid}:${Date.now()}`;
      await client.set(tmpKey, "1", { EX: 5 });
      await client.del(tmpKey);
      return "rw";
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/\bREADONLY\b/i.test(msg)) return "ro";
      return "fail";
    } finally {
      try {
        if (client.isOpen) await client.quit();
      } catch {
        /* ignore */
      }
    }
  };

  const first = await tryUrl(primaryUrl);
  if (first === "ro") return true;
  if (first === "rw") return false;

  const second = await tryUrl(fallbackUrl);
  return second === "ro";
}

/* ──────────────────────────────────────────────────────────────────── */
/*  Public shape                                                       */
/* ──────────────────────────────────────────────────────────────────── */

export type HealthSnapshot = {
  internetOk: boolean;
  redisTcpOk: boolean;
  redisReadonly: boolean;
  mode: "Unavailable" | "Read-Only" | "Read-Write";
  stamp: number;
  blocker?: "global" | "partial" | null;
  reasons?: string[];
};

export async function snapshotHealth(): Promise<HealthSnapshot> {
  const [internetOkRaw, anyPortReachable] = await Promise.all([
    checkBinanceStatus(),
    tcpReachable(),
  ]);

  const redisTcpOk = internetOkRaw && anyPortReachable;

  let readonly = false;
  if (redisTcpOk) {
    try {
      readonly = await probeReadonly();
    } catch {
      readonly = false;
    }
  }

  const mode: HealthSnapshot["mode"] =
    !internetOkRaw || !redisTcpOk
      ? "Unavailable"
      : readonly
      ? "Read-Only"
      : "Read-Write";

  const reasons: string[] = [];
  if (!internetOkRaw) reasons.push("internet_offline");
  if (!redisTcpOk) reasons.push("redis_tcp_down");
  if (readonly) reasons.push("redis_readonly");

  const blocker: "global" | "partial" | null =
    !internetOkRaw || !redisTcpOk ? "global" : readonly ? "partial" : null;

  return {
    internetOk: internetOkRaw,
    redisTcpOk,
    redisReadonly: readonly,
    mode,
    stamp: Date.now(),
    blocker,
    reasons,
  };
}
