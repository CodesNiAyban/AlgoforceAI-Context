"use client";

import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Monitor,
  OctagonAlert,
  Settings,
  Zap,
} from "lucide-react";
import * as React from "react";
import { useStatusWS, type SystemFeedLine } from "./WatchdogWS";

type Sev = "info" | "warn" | "error" | "severe";

const ZONE = "Asia/Manila";

const DATE_KEY_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const DATE_NUM_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE,
  month: "numeric",
  day: "numeric",
  year: "numeric",
});
const WDAY_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE,
  weekday: "long",
});
const TIME_12H_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function timeText(ms: number): string {
  const parts = TIME_12H_FMT.formatToParts(new Date(ms));
  const hour = parts.find((p) => p.type === "hour")?.value ?? "";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "";
  const period = (
    parts.find((p) => p.type === "dayPeriod")?.value ?? ""
  ).toUpperCase();
  return `${hour}:${minute} ${period}`;
}

function dateKeyFromDate(d: Date): string {
  const parts = DATE_KEY_PARTS.formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value ?? "0000";
  const m = parts.find((p) => p.type === "month")?.value ?? "00";
  const day = parts.find((p) => p.type === "day")?.value ?? "00";
  return `${y}-${m}-${day}`;
}
function dateKey(ms: number): string {
  return dateKeyFromDate(new Date(ms));
}
function todayKey(): string {
  return dateKeyFromDate(new Date());
}
function yesterdayKey(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return dateKeyFromDate(d);
}
function dayBadgeText(ms: number): string {
  const d = new Date(ms);
  const key = dateKey(ms);
  const tKey = todayKey();
  const yKey = yesterdayKey();
  const label =
    key === tKey ? "Today" : key === yKey ? "Yesterday" : WDAY_FMT.format(d);
  const date = DATE_NUM_FMT.format(d);
  return `${label} ${date}`;
}

const ROLE_ICON: Record<
  NonNullable<SystemFeedLine["role"]>,
  React.ComponentType<{ className?: string }>
> = {
  watchdog: Eye,
  system: Monitor,
};
const ASSISTANT_ICON = Bot;

const pillFor = (
  sev: Sev,
): {
  cls: string;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
} => {
  switch (sev) {
    case "severe":
      return {
        cls: "bg-red-600/25 text-red-200 ring-1 ring-red-500/50",
        label: "SEVERE",
        Icon: AlertTriangle,
      };
    case "error":
      return {
        cls: "bg-rose-600/20 text-rose-200 ring-1 ring-rose-500/40",
        label: "ERROR",
        Icon: OctagonAlert,
      };
    case "warn":
      return {
        cls: "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40",
        label: "WARNING",
        Icon: Zap,
      };
    default:
      return {
        cls: "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40",
        label: "INFO",
        Icon: CheckCircle2,
      };
  }
};

function levelToBaseSev(level: string | undefined): Exclude<Sev, "severe"> {
  const lv = String(level || "").toLowerCase();
  if (lv.includes("warn")) return "warn";
  if (lv.includes("error") || lv.includes("crit") || lv.includes("fail"))
    return "error";
  return "info";
}

function refineSevByText(base: Exclude<Sev, "severe">, text: string): Sev {
  const t = text.toLowerCase().trim();

  if (
    t.startsWith("resolved") ||
    t.startsWith("cleared") ||
    t.startsWith("connecting") ||
    t.startsWith("connected")
  ) {
    return "info";
  }

  const isInternet =
    t.includes("internet") &&
    (t.includes("offline") || t.includes("down") || t.includes("connection"));
  const isSshOrRedisOffline =
    t.includes("ssh redis") ||
    t.includes("redis offline") ||
    (t.includes("redis") && t.includes("disconnected"));
  const isBinanceDown =
    t.includes("binance") &&
    (t.includes("unavailable") ||
      t.includes("api down") ||
      t.includes("offline"));

  if (isInternet || isSshOrRedisOffline || isBinanceDown) return "severe";

  if (
    t.includes("readonly") ||
    t.includes("read-only") ||
    t.includes("read only")
  ) {
    return "warn";
  }

  return base;
}

const DaySeparator: React.FC<{ ts: number }> = ({ ts }) => {
  const label = dayBadgeText(ts);
  return (
    <div className="my-2 flex items-center gap-3">
      <div className="h-px flex-1 bg-zinc-800/70" />
      <span
        className="rounded-full bg-zinc-800/80 px-3 py-1 text-[11px] font-semibold tracking-wide text-zinc-300 ring-1 ring-zinc-700"
        suppressHydrationWarning
      >
        {label}
      </span>
      <div className="h-px flex-1 bg-zinc-800/70" />
    </div>
  );
};

const Bubble: React.FC<{
  role: "system" | "watchdog" | "assistant";
  ts: number;
  text: string;
  sev: Sev;
}> = ({ role, ts, text, sev }) => {
  const pill = pillFor(sev);
  const RoleIcon =
    role === "assistant" ? ASSISTANT_ICON : (ROLE_ICON[role] ?? Settings);

  return (
    <div className="flex items-start justify-start gap-3">
      <div className="mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-800/80 ring-1 ring-zinc-700">
        <RoleIcon className="h-4 w-4 text-zinc-200" />
      </div>

      <div className="max-w-[92%] rounded-2xl bg-zinc-800/80 px-4 py-3 text-zinc-100 shadow-sm ring-1 ring-zinc-700 sm:max-w-[82%] lg:max-w-[70%]">
        <div className="mb-1 flex items-center gap-2 text-[10px] tracking-wide uppercase sm:text-[11px]">
          <span className="font-semibold text-zinc-400">
            {role.toUpperCase()}
          </span>
          <span className="text-zinc-500">•</span>
          <span className="text-zinc-400" suppressHydrationWarning>
            {timeText(ts)}
          </span>
          <span
            className={cn(
              "ml-2 inline-flex items-center gap-1 rounded-full px-2 py-[2px] text-[10px] font-bold",
              pill.cls,
            )}
            title={pill.label}
          >
            <pill.Icon className="h-3 w-3" />
            {pill.label}
          </span>
        </div>
        <div className="text-left text-[13px] leading-6 whitespace-pre-wrap sm:text-[14px] sm:leading-7">
          {text}
        </div>
      </div>
    </div>
  );
};

export const SystemFeedPanel: React.FC = () => {
  const { feed } = useStatusWS();

  // Historical lines we prepend before live feed
  const [history, setHistory] = React.useState<SystemFeedLine[]>([]);
  const [hasMore, setHasMore] = React.useState<boolean>(true);
  const [nextBefore, setNextBefore] = React.useState<number | null>(null);
  const [loading, setLoading] = React.useState<boolean>(false);

  // If API 404s once, stop trying to load older
  const apiAvailableRef = React.useRef<boolean>(true);

  // Track if we just prepended to avoid auto-scroll-to-bottom
  const didPrependRef = React.useRef<boolean>(false);

  const all = React.useMemo(() => [...history, ...feed], [history, feed]);

  // Collapsible open state — deterministic on SSR; persisted after mount
  const [open, setOpen] = React.useState<boolean>(true);
  React.useEffect(() => {
    const raw = window.localStorage.getItem("wdg.systemfeed.open");
    if (raw != null) setOpen(raw !== "0");
  }, []);
  React.useEffect(() => {
    window.localStorage.setItem("wdg.systemfeed.open", open ? "1" : "0");
  }, [open]);

  // Scroll container + autoscroll on new live lines (but not when prepending)
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const lastLenRef = React.useRef<number>(0);
  React.useEffect(() => {
    if (!open) return;

    if (didPrependRef.current) {
      didPrependRef.current = false;
      lastLenRef.current = all.length;
      return;
    }

    if (all.length === lastLenRef.current) return;
    lastLenRef.current = all.length;

    const el = scrollRef.current;
    if (!el) return;
    const id = requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    });
    return () => cancelAnimationFrame(id);
  }, [all.length, open]);

  // Set initial cursor: oldest of the live feed after provider hydrates
  React.useEffect(() => {
    if (feed.length > 0) {
      setNextBefore(feed[0]!.ts);
    }
  }, [feed, feed.length]);

  const topSentinelRef = React.useRef<HTMLDivElement | null>(null);

  const loadOlder = React.useCallback(async () => {
    if (loading || !hasMore || nextBefore === null || !apiAvailableRef.current)
      return;

    const el = scrollRef.current;
    const prevScrollHeight = el?.scrollHeight ?? 0;

    try {
      setLoading(true);
      const q = new URLSearchParams();
      q.set("limit", "100");
      q.set("before", String(nextBefore));

      const res = await fetch(`/api/watchdog/system-feed?${q.toString()}`, {
        cache: "no-store",
      });

      if (res.status === 404) {
        apiAvailableRef.current = false;
        setHasMore(false);
        return;
      }
      if (!res.ok) return;

      const j = (await res.json()) as {
        ok?: boolean;
        lines?: Array<{
          level: string;
          text: string;
          ts: number;
          role?: "system" | "watchdog";
        }>;
        page?: { hasMore?: boolean; nextBefore?: number | null };
      };

      const older = (j?.lines ?? []).map<SystemFeedLine>((l) => ({
        type: "system",
        level: l.level,
        text: l.text,
        ts: l.ts,
        role: l.role === "system" ? "system" : "watchdog",
      }));

      if (older.length) {
        didPrependRef.current = true;
        setHistory((cur) => [...older, ...cur]);
        setNextBefore(j?.page?.nextBefore ?? null);
        if (j?.page?.hasMore === false || j?.page?.nextBefore == null)
          setHasMore(false);

        requestAnimationFrame(() => {
          const newScrollHeight = el?.scrollHeight ?? 0;
          if (el)
            el.scrollTop =
              newScrollHeight - prevScrollHeight + (el.scrollTop ?? 0);
        });
      } else {
        setHasMore(false);
      }
    } finally {
      setLoading(false);
    }
  }, [loading, hasMore, nextBefore]);

  // Attach IO
  React.useEffect(() => {
    const root = scrollRef.current;
    const target = topSentinelRef.current;
    if (!root || !target) return;
    if (!hasMore || nextBefore === null || !apiAvailableRef.current) return;

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            void loadOlder();
          }
        }
      },
      { root, rootMargin: "0px", threshold: 1.0 },
    );

    io.observe(target);
    return () => io.disconnect();
  }, [hasMore, nextBefore, loadOlder]);

  // Render with day separators
  const items: React.ReactNode[] = [];
  let prevKey: string | null = null;
  all.forEach((ln, idx) => {
    const role: "system" | "watchdog" | "assistant" = ln.role ?? "watchdog";
    const base = levelToBaseSev(ln.level);
    const sev: Sev = refineSevByText(base, ln.text);

    const k = dateKey(ln.ts);
    if (k !== prevKey) {
      items.push(<DaySeparator key={`sep-${k}-${idx}`} ts={ln.ts} />);
      prevKey = k;
    }

    items.push(
      <Bubble
        key={`b-${ln.ts}-${idx}-${ln.text.slice(0, 8)}`}
        role={role}
        ts={ln.ts}
        text={ln.text}
        sev={sev}
      />,
    );
  });

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className={cn(
        "flex min-h-0 flex-col",
        open
          ? "flex-1 shrink-0 rounded-xl border border-zinc-800/80 bg-zinc-900/80 backdrop-blur"
          : "shrink-0 rounded-xl border border-zinc-800/80 bg-zinc-900/80 backdrop-blur",
      )}
    >
      {!open && (
        <div className="flex items-center gap-2">
          <div className="ml-2 text-[12px] font-semibold tracking-wide text-zinc-400">
            SYSTEM FEED
          </div>
          <div className="ml-auto">
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="gap-1 text-zinc-300 hover:text-zinc-100"
              >
                <ChevronDown className="h-4 w-4" />
                Show
              </Button>
            </CollapsibleTrigger>
          </div>
        </div>
      )}

      <CollapsibleContent className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-2">
          <div className="ml-2 text-[12px] font-semibold tracking-wide text-zinc-400">
            SYSTEM FEED
          </div>
          <div className="ml-auto">
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="text-zinc-300 hover:text-zinc-100"
              >
                <ChevronUp className="h-4 w-4" />
                Hide
              </Button>
            </CollapsibleTrigger>
          </div>
        </div>

        <div
          ref={scrollRef}
          className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-zinc-800/80 bg-zinc-950/50 p-4"
        >
          {/* top sentinel for infinite scroll */}
          <div ref={topSentinelRef} />

          {/* manual fallback button only when we can actually load older */}
          {hasMore && nextBefore !== null && apiAvailableRef.current && (
            <div className="mb-2 flex justify-center">
              <Button
                variant="ghost"
                size="sm"
                disabled={loading}
                onClick={() => void loadOlder()}
              >
                {loading ? "Loading…" : "Load older"}
              </Button>
            </div>
          )}

          <div className="mx-auto flex w-full max-w-[min(84ch,100%)] flex-col gap-3 sm:gap-4">
            {all.length ? (
              items
            ) : (
              <div className="text-center text-xs text-zinc-500">
                No system events yet.
              </div>
            )}
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
};
