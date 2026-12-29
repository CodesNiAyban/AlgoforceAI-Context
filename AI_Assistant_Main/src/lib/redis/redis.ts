/* eslint-disable no-console */
import { createClient } from "redis";
import type { Pairs } from "@prisma/client";
import { baselineUsd } from "@/app/utils/baseline-balance";

/* ──────────────────────────────────────────────────────────────────── */
/*  Public types & health                                              */
/* ──────────────────────────────────────────────────────────────────── */

export type RedisMode = "prod" | "test";

export type RedisHealth = {
  status: "idle" | "connecting" | "ready" | "ended";
  mode: RedisMode;
  lastError?: { message: string; at: number };
  lastPongAt?: number;
  latencyMs?: number;
};

/* ──────────────────────────────────────────────────────────────────── */
/*  Errors                                                             */
/* ──────────────────────────────────────────────────────────────────── */

export class RedisTimeoutError extends Error {
  constructor(ms: number) {
    super(`Redis connection timed out after ${ms} ms`);
    this.name = "RedisTimeoutError";
  }
}
export class RedisConnectError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "RedisConnectError";
  }
}
export class RedisMissingKeyError extends Error {
  constructor(key: string) {
    super(`Key '${key}' not found`);
    this.name = "RedisMissingKeyError";
  }
}
export class RedisParseError extends Error {
  constructor(key: string) {
    super(`Value of key '${key}' is not valid JSON`);
    this.name = "RedisParseError";
  }
}

/* ──────────────────────────────────────────────────────────────────── */
/*  Config & env                                                       */
/* ──────────────────────────────────────────────────────────────────── */

type ClientT = ReturnType<typeof createClient>;

const CONNECT_TIMEOUT_MS = Number(process.env.REDIS_CONNECT_TIMEOUT ?? "8000");
const PING_INTERVAL_MS = 5_000;

const toBool = (v: string | undefined): boolean =>
  /^(1|true|yes|on)$/i.test(v ?? "");

const isIp = (h: string): boolean =>
  /^(?:\d{1,3}\.){3}\d{1,3}$/.test(h) || h.includes(":");

/** Default mode from env: REDIS_PORT or NEXT_PUBLIC_APP_ENV */
function defaultMode(): RedisMode {
  const p = Number(process.env.REDIS_PORT ?? "");
  if (p === 6381) return "test";
  if (p === 6381) return "prod";
  return process.env.NEXT_PUBLIC_APP_ENV === "testing" ? "test" : "prod";
}

/* ──────────────────────────────────────────────────────────────────── */
/*  Connection options builder                                         */
/* ──────────────────────────────────────────────────────────────────── */

type RedisOptions = Parameters<typeof createClient>[0];

type BuiltOptions = {
  label: string;
  opts: RedisOptions;
};

function buildOptions(mode: RedisMode): BuiltOptions {
  // Host/port: allow overrides; keep sensible defaults per mode.
  const host = (process.env.REDIS_HOST ?? "localhost").trim();
  const port =
    Number(process.env.REDIS_PORT ?? (mode === "prod" ? 6381 : 6381)) ||
    (mode === "prod" ? 6381 : 6381);

  // TLS rules:
  // - 6381 implies TLS, unless REDIS_TLS explicitly disables.
  // - You can force TLS with REDIS_TLS=true.
  const tlsWanted = port === 6381 || toBool(process.env.REDIS_TLS);
  const sni =
    process.env.REDIS_SNI ??
    // If dialing a real hostname (not localhost/IP), default SNI to the host.
    (tlsWanted && !isIp(host) && host !== "localhost" ? host : undefined);

  // Optional ACL (if you use Redis ACLs)
  const username = process.env.REDIS_USERNAME?.trim();
  const password = process.env.REDIS_PASSWORD?.trim();

  // Reconnect + socket hygiene
  const socketCommon = {
    reconnectStrategy: (retries: number) =>
      Math.min(1000 * 2 ** retries, 10_000),
    keepAlive: true,
    keepAliveInitialDelay: 10_000,
    noDelay: true,
  };

  // For TLS, we cannot use `redis://` URL; pass socket options with tls + servername.
  // For plain TCP, a URL is fine.
  const opts: RedisOptions = tlsWanted
    ? {
        username,
        password,
        disableOfflineQueue: true,
        socket: {
          host,
          port,
          tls: true,
          servername: sni, // **critical** for AWS ElastiCache Serverless behind tunnels
          ...socketCommon,
        },
      }
    : {
        username,
        password,
        disableOfflineQueue: true,
        url: `redis://${host}:${port}`,
        socket: {
          ...socketCommon,
        },
      };

  const label = tlsWanted
    ? `rediss://${host}:${port}${sni ? ` (SNI=${sni})` : ""}`
    : `redis://${host}:${port}`;

  return { label, opts };
}

/* ──────────────────────────────────────────────────────────────────── */
/*  Singleton state + health                                           */
/* ──────────────────────────────────────────────────────────────────── */

let mode: RedisMode = defaultMode();
let client: ClientT | null = null;
let connectOnce: Promise<ClientT> | null = null;
let pingTimer: NodeJS.Timeout | null = null;

const health: RedisHealth = { status: "idle", mode };

export function getRedisHealth(): RedisHealth {
  return { ...health };
}

/* ──────────────────────────────────────────────────────────────────── */
/*  Lifecycle helpers                                                  */
/* ──────────────────────────────────────────────────────────────────── */

function attachHandlers(c: ClientT, label: string): void {
  health.status = "connecting";

  c.on("ready", () => {
    health.status = "ready";
  });

  c.on("end", () => {
    health.status = "ended";
  });

  c.on("error", (err: unknown) => {
    const e = err as Error;
    health.lastError = { message: e.message, at: Date.now() };
    console.error(`[redis:${label}] ${e.message}`);
  });
}

function startPingLoop(c: ClientT): void {
  if (pingTimer) return;
  pingTimer = setInterval(async () => {
    if (!c.isOpen) return;
    const t0 = Date.now();
    try {
      await c.ping();
      health.lastPongAt = Date.now();
      health.latencyMs = health.lastPongAt - t0;
    } catch (err) {
      const e = err as Error;
      health.lastError = { message: e.message, at: Date.now() };
    }
  }, PING_INTERVAL_MS);
  pingTimer.unref?.();
}

async function connectWithTimeout(c: ClientT): Promise<void> {
  await Promise.race([
    c.connect(),
    new Promise<never>((_, rej) => {
      const id = setTimeout(
        () => rej(new RedisTimeoutError(CONNECT_TIMEOUT_MS)),
        CONNECT_TIMEOUT_MS,
      );
      (id as unknown as { unref?: () => void }).unref?.();
    }),
  ]);
}

function rewriteTlsSniError(err: unknown, label: string): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("Hostname/IP does not match certificate's altnames")) {
    const hint =
      "If you are tunneling to AWS ElastiCache Serverless, set REDIS_SNI to your full AWS endpoint (e.g. redis.example.invalid) so SNI matches the certificate, even if host=localhost.";
    return new RedisConnectError(`${msg} [${label}] – ${hint}`);
  }
  return new RedisConnectError(`${msg} [${label}]`);
}

/* ──────────────────────────────────────────────────────────────────── */
/*  Public connect API                                                 */
/* ──────────────────────────────────────────────────────────────────── */

async function connectInternal(): Promise<ClientT> {
  if (client) return client;

  const { label, opts } = buildOptions(mode);
  const c = createClient(opts);
  attachHandlers(c, label);

  try {
    await connectWithTimeout(c);
    client = c;
    startPingLoop(c);
    return c;
  } catch (err) {
    // Clean up and surface a clear message (esp. for TLS SNI issues)
    try {
      await c.quit();
    } catch {
      /* ignore */
    }
    client = null;
    throw rewriteTlsSniError(err, label);
  }
}

/** Primary accessor – one client for the whole app. */
export async function getRedis(): Promise<ClientT> {
  if (!connectOnce) connectOnce = connectInternal();
  return connectOnce;
}

/** Optional warm-up (non-blocking). */
export function ensureRedis(): void {
  void getRedis();
}

/** Switch deterministically between 'prod' (6381) and 'test' (6381). */
export async function switchRedisMode(next: RedisMode): Promise<void> {
  if (next === mode) return;
  // Tear down the old client before switching.
  if (client) {
    try {
      await client.quit();
    } catch {
      /* ignore */
    }
    client = null;
  }
  mode = next;
  health.mode = next;
  connectOnce = null;
  await getRedis(); // Eagerly connect to validate the new target
}

/** Read current mode. */
export function getRedisMode(): RedisMode {
  return mode;
}

/** For tests/shutdowns. */
export async function closeRedis(): Promise<void> {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  if (client) {
    try {
      await client.quit();
    } finally {
      client = null;
      connectOnce = null;
      health.status = "ended";
    }
  }
}

/* ──────────────────────────────────────────────────────────────────── */
/*  Safe getters                                                       */
/* ──────────────────────────────────────────────────────────────────── */

async function safeGet(key: string): Promise<string> {
  const c = await getRedis();
  const val = await c.get(key);
  if (val === null) throw new RedisMissingKeyError(key);
  return val;
}

/** Fetch + strict JSON parse with clean failure semantics. */
export async function getJson<T>(key: string): Promise<T> {
  const raw = await safeGet(key);
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new RedisParseError(key);
  }
}

/* ──────────────────────────────────────────────────────────────────── */
/*  parsePairsDict – handles all known Redis pair formats              */
/* ──────────────────────────────────────────────────────────────────── */

interface PairObj {
  pair: string;
  // Allow additional properties without loosening typing elsewhere
  [k: string]: unknown;
}
function isPairObj(v: unknown): v is PairObj {
  return (
    typeof v === "object" &&
    v !== null &&
    "pair" in v &&
    typeof (v as Record<string, unknown>).pair === "string"
  );
}

function parsePairsDict(
  dict: Record<string, unknown>,
): Omit<Pairs, "id" | "accountId">[] {
  const out: Omit<Pairs, "id" | "accountId">[] = [];
  const seen = new Set<string>();
  const ts = new Date();

  for (const [key, val] of Object.entries(dict)) {
    if (seen.has(key)) continue;
    seen.add(key);

    let pairStr: string | null = null;

    if (key.startsWith("pair_")) {
      if (typeof val === "string" && val.includes("_")) pairStr = val;
      else if (isPairObj(val)) pairStr = val.pair;
    } else if (key.includes("_")) {
      pairStr = key;
    }
    if (!pairStr) continue;

    const [symbol1, symbol2] = pairStr.split("_");
    if (!symbol1 || !symbol2) continue;

    out.push({
      pairName: key,
      symbol1,
      symbol2,
      createdAt: ts,
      updatedAt: ts,
    });
  }
  return out;
}

/* ──────────────────────────────────────────────────────────────────── */
/*  Public helpers                                                     */
/* ──────────────────────────────────────────────────────────────────── */

export async function pairsFromRedis(
  accountKey: string,
): Promise<Omit<Pairs, "id" | "accountId">[]> {
  const raw = await safeGet(accountKey);
  return parsePairsDict(JSON.parse(raw) as Record<string, unknown>);
}

export async function futuresBalanceUsd(
  accountKey: string,
): Promise<number | null> {
  try {
    return baselineUsd(accountKey);
  } catch (err) {
    console.error(
      `[futuresBalanceUsd] Failed for '${accountKey}': ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return null;
  }
}
