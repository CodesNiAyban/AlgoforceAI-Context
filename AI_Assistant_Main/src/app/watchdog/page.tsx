// app/watchdog/page.tsx
"use client";

import { useSearchParams } from "next/navigation";
import * as React from "react";
import { StatusGrid } from "./components/StatusGrid";

// shared WS provider + types
import {
  WatchdogWSProvider,
  type InsertPayload,
} from "./components/WatchdogWS";

// separate bell component that uses the same WS
import { ChatBell } from "./components/ChatBell";

// split panels
import { SystemFeedPanel } from "./components/SystemFeedPanel";
import { AssistantChatPanel } from "./components/AssistantChatPanel";
import { MonitorBar } from "./components/MonitorBar";

/* ---------- local types ---------- */
type AccountDTO = {
  id: string;
  binanceName?: string;
  redisName?: string;
  dbName?: string;
  leverage?: number;
};

type GridAccount = {
  id: string;
  title: string;
  leverage: string;
  aws: string;
  // New: aliases used for matching errors: redisName, binanceName, dbName, id
  aliases?: string[];
};

/* ---------- helpers ---------- */
const mapAccount = (a: AccountDTO): GridAccount => {
  const redisName = a.redisName?.toString();
  const binanceName = a.binanceName?.toString();
  const dbName = a.dbName?.toString();
  const rawId = a.id?.toString() ?? "acct";

  // Canonical ID for the grid + matching; prefer redisName, then binanceName
  const canonicalSource = redisName ?? binanceName ?? dbName ?? rawId;
  const id = canonicalSource.toLowerCase();

  // Build alias set so errors can use either af2 or algoforce2 l3, etc.
  const aliasSet = new Set<string>();
  [redisName, binanceName, dbName, rawId].forEach((name) => {
    if (name) aliasSet.add(name.toLowerCase());
  });
  aliasSet.add(id);

  return {
    id,
    // Human-facing label: show Binance name if present, otherwise redisName/id
    title: binanceName ?? redisName ?? rawId,
    leverage: `${a.leverage ?? 1}x`,
    aws: a.dbName ?? "—",
    aliases: Array.from(aliasSet),
  };
};

/* ---------- page ---------- */
export default function Page() {
  const [accounts, setAccounts] = React.useState<GridAccount[] | null>(null);
  const [loadErr, setLoadErr] = React.useState<string | null>(null);

  // fetch accounts
  React.useEffect(() => {
    let dead = false;
    (async () => {
      try {
        setLoadErr(null);
        const r = await fetch("/api/accounts/public", { cache: "no-store" });
        if (!r.ok) throw new Error(`GET /api/accounts/public → ${r.status}`);
        const data = (await r.json()) as { accounts: AccountDTO[] };
        if (!dead) setAccounts((data.accounts ?? []).map(mapAccount));
      } catch (e) {
        if (!dead)
          setLoadErr(
            e instanceof Error ? e.message : "Failed to load accounts",
          );
      }
    })();
    return () => {
      dead = true;
    };
  }, []);

  /* ---------- Chat-bell → AssistantPanel bridge ---------- */
  const insertRef = React.useRef<((payload: InsertPayload) => void) | null>(
    null,
  );
  const pendingRef = React.useRef<InsertPayload | null>(null);

  const handleSendFromBell = React.useCallback((payload: InsertPayload) => {
    const fn = insertRef.current;
    if (fn) fn(payload);
    else pendingRef.current = payload;
  }, []);

  // URL ?initial=... (auto-send)
  const search = useSearchParams();
  React.useEffect(() => {
    const q = search.get("initial");
    if (!q) return;
    const payload: InsertPayload = { text: q, auto: true };
    const fn = insertRef.current;
    if (fn) fn(payload);
    else pendingRef.current = payload;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <WatchdogWSProvider>
      <main className="flex h-[100dvh] flex-col">
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-zinc-800/80 px-5 py-3">
          <div className="text-[15px] font-semibold tracking-wide">
            Realtime Watchdog
          </div>
          <div className="ml-auto">
            <ChatBell
              onSend={(text: string) =>
                handleSendFromBell({ text, auto: true })
              }
            />
          </div>
        </div>

        {/* Body */}
        <div className="flex flex-1 gap-4 overflow-hidden px-4 py-4">
          {/* LEFT: status grid */}
          <section className="flex min-w-0 basis-[70%] flex-col overflow-hidden">
            {!accounts && !loadErr ? (
              <div className="grid flex-1 grid-cols-[repeat(auto-fill,minmax(300px,300px))] content-start gap-3 overflow-y-auto pr-1">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-[210px] animate-pulse rounded-2xl border border-zinc-800/80 bg-zinc-900/40"
                  />
                ))}
              </div>
            ) : loadErr ? (
              <div className="rounded-xl border border-red-900/40 bg-red-950/40 p-4 text-sm text-red-300">
                {loadErr}
              </div>
            ) : (
              <StatusGrid accounts={accounts ?? []} />
            )}
          </section>

          {/* RIGHT: monitor bar + split feed + assistant chat */}
          <aside className="flex min-w-0 basis-[30%] flex-col overflow-hidden">
            <div className="flex h-full min-h-0 flex-col gap-3">
              <MonitorBar />
              <SystemFeedPanel />
              <AssistantChatPanel
                registerInsert={(fn) => {
                  // store the bridge and flush any pending payload
                  insertRef.current = fn;
                  if (pendingRef.current) {
                    fn(pendingRef.current);
                    pendingRef.current = null;
                  }
                }}
              />
            </div>
          </aside>
        </div>
      </main>
    </WatchdogWSProvider>
  );
}
