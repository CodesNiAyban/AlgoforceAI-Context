"use client";

import { JSX, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Bell,
  BellDot,
  Cable,
  Lock,
  WifiOff,
  CloudLightning,
  CloudAlert,
  Cloud,
  GitCompare,
  AlertTriangle,
  CloudOff,
  type LucideIcon,
  RefreshCcw,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from "@/components/ui/tooltip";

import { keyFor, useStatusWS, type ErrorInfo } from "./WatchdogWS";

type Props = {
  onSend: (text: string) => void;
  size?: number;
  onErrorsChange?: (errors: ErrorInfo[]) => void;
};

/** 4-tier severity with SEVERE=4 for Internet/SSH/Binance outages */
type SevNum = 1 | 2 | 3 | 4;

/** LOWERCASE keys – backend normalizes error.type to lowercase. */
const TYPE_SEVERITY: Record<string, SevNum> = {
  // SEVERE (4) — Internet / SSH / Binance API outages
  "internet connection issue": 4,
  "internet offline": 4,
  "internet down": 4,
  "no internet": 4,
  "redis offline": 4,
  "ssh offline": 4,
  "ssh redis offline": 4,
  "ssh redis disconnected issue": 4,
  "ssh redis is disconnected": 4,
  "binance http unavailable": 4,
  "binance api down": 4,
  "binance offline": 4,

  // ERROR (3) — everything else by default
  "l3 aws error": 3,
  "l2 aws error": 3,
  "l1 aws error": 3,
  "trade mismatch": 3,
  "positions mismatch": 3,
  "positions discrepancy": 3,

  // WARNING (2) — read-only only
  "redis is on readonly mode": 2,
  "redis readonly": 2,
  "redis:readonly": 2,
};

const TYPE_ICON: Record<string, LucideIcon> = {
  "redis offline": Cable,
  "ssh offline": Cable,
  "ssh redis offline": Cable,
  "ssh redis disconnected issue": Cable,
  "ssh redis is disconnected": Cable,
  "redis is on readonly mode": Lock,
  "redis readonly": Lock,
  "redis:readonly": Lock,
  "internet connection issue": WifiOff,
  "internet offline": WifiOff,
  "internet down": WifiOff,
  "no internet": WifiOff,
  "binance http unavailable": CloudOff,
  "binance api down": CloudOff,
  "binance offline": CloudOff,
  "l3 aws error": CloudLightning,
  "trade mismatch": GitCompare,
  "positions mismatch": GitCompare,
  "positions discrepancy": GitCompare,
  "trying to reconnect to redis": RefreshCcw,
  "l2 aws error": CloudAlert,
  "l1 aws error": Cloud,
};

const severityOf = (e: ErrorInfo): SevNum => {
  const t = String(e.type ?? "").toLowerCase();
  if (t in TYPE_SEVERITY) return TYPE_SEVERITY[t];
  const s = String(e.severity ?? "").toLowerCase();
  if (s === "crit") return 4; // treat incoming "crit" as SEVERE
  if (s === "warn") return 2;
  return 3; // default ERROR if unknown
};

const sevOrder = (n: SevNum): number =>
  n === 4 ? 0 : n === 3 ? 1 : n === 2 ? 2 : 3;

const sevClasses = (
  n: SevNum,
): { icon: string; accent: string; badge: string; badgeText: string } => {
  switch (n) {
    case 4:
      return {
        icon: "text-red-500",
        accent: "border-l-2 border-red-600/70",
        badge: "bg-red-600/20 text-red-300 ring-1 ring-red-600/40",
        badgeText: "SEVERE",
      };
    case 3:
      return {
        icon: "text-orange-400",
        accent: "border-l-2 border-orange-500/60",
        badge: "bg-orange-500/20 text-orange-300 ring-1 ring-orange-500/40",
        badgeText: "ERROR",
      };
    case 2:
      return {
        icon: "text-amber-300",
        accent: "border-l-2 border-amber-500/60",
        badge: "bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40",
        badgeText: "WARNING",
      };
    default:
      return {
        icon: "text-zinc-300",
        accent: "border-l-2 border-zinc-500/50",
        badge: "bg-zinc-700/40 text-zinc-200 ring-1 ring-zinc-600/40",
        badgeText: "INFO",
      };
  }
};

function AccountBadges({ accounts }: { accounts: string[] }): JSX.Element {
  if (!accounts.length) return <></>;
  const shown = accounts.slice(0, 3);
  const rest = Math.max(0, accounts.length - 3);
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {shown.map((a) => (
        <Badge
          key={a}
          variant="secondary"
          className="h-5 rounded-sm px-1.5 text-[10px] font-medium"
          title={a}
        >
          {a}
        </Badge>
      ))}
      {rest > 0 && (
        <Badge
          className="h-5 rounded-sm bg-zinc-700/40 px-1.5 text-[10px] font-medium text-zinc-200"
          title={`${rest} more`}
        >
          +{rest}
        </Badge>
      )}
    </div>
  );
}

export function ChatBell({
  onSend,
  size = 20,
  onErrorsChange,
}: Props): JSX.Element {
  const { errors } = useStatusWS();

  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState<Set<string>>(new Set());
  const prevKeysRef = useRef<Set<string>>(new Set());

  // unread tracking + external callback
  useEffect(() => {
    onErrorsChange?.(errors);

    const incomingKeys = new Set(errors.map(keyFor));
    const prevKeys = prevKeysRef.current;

    setUnread((prev) => {
      const next = new Set([...prev].filter((k) => incomingKeys.has(k)));
      for (const k of incomingKeys) if (!prevKeys.has(k)) next.add(k);
      return next;
    });

    prevKeysRef.current = incomingKeys;
  }, [errors, onErrorsChange]);

  const unreadCount = unread.size;
  const hasErrors = errors.length > 0;

  const sorted = useMemo(
    () =>
      [...errors].sort((a, b) => {
        const sa = severityOf(a);
        const sb = severityOf(b);
        if (sa !== sb) return sevOrder(sa) - sevOrder(sb);
        const ua = unread.has(keyFor(a)) ? 0 : 1;
        const ub = unread.has(keyFor(b)) ? 0 : 1;
        if (ua !== ub) return ua - ub;
        return (a.type ?? "").localeCompare(b.type ?? "");
      }),
    [errors, unread],
  );

  return (
    <TooltipProvider delayDuration={300}>
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                className="relative p-1"
                aria-label="Notifications"
              >
                {unreadCount > 0 ? (
                  <motion.div
                    style={{
                      display: "inline-block",
                      originX: "50%",
                      originY: "50%",
                    }}
                    animate={{ rotate: [0, -12, 12, -8, 8, 0] }}
                    transition={{ repeat: Infinity, duration: 1.2 }}
                  >
                    <BellDot
                      style={{ width: size, height: size }}
                      className="text-destructive"
                      aria-hidden
                    />
                  </motion.div>
                ) : (
                  <>
                    <Bell
                      style={{ width: size, height: size }}
                      className={hasErrors ? "text-destructive" : "text-primary"}
                      aria-hidden
                    />
                    {/* subtle dot when there are errors but none unread */}
                    {hasErrors && (
                      <span
                        className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-red-500"
                        aria-hidden
                      />
                    )}
                  </>
                )}

                {/* 🔙 Returned: numeric badge when there are UNREAD items */}
                {unreadCount > 0 && (
                  <Badge
                    variant="destructive"
                    className="absolute -top-1 -right-1 h-5 min-w-[20px] justify-center rounded-full px-1 text-[10px] leading-5"
                    aria-hidden
                  >
                    {unreadCount}
                  </Badge>
                )}
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="end">
            Notifications
          </TooltipContent>
        </Tooltip>

        <PopoverContent
          side="bottom"
          align="end"
          className="w-80 p-0"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <div className="px-4 py-2">
            <div className="text-xs font-semibold tracking-wide text-zinc-400">
              {hasErrors ? "Notifications" : "No Notifications"}
            </div>
          </div>

          <Separator />

          <ScrollArea className="max-h-72">
            {hasErrors ? (
              <ul role="listbox" aria-label="Notifications">
                {sorted.map((err) => {
                  const k = keyFor(err);
                  const isUnread = unread.has(k);
                  const t = (err.type ?? "ERROR").toLowerCase();
                  const sev = severityOf(err);
                  const classes = sevClasses(sev);
                  const Icon = TYPE_ICON[t] ?? AlertTriangle;
                  const accounts = (err.accounts ?? []).filter(Boolean);
                  const acctText = accounts.join(", ");
                  const title = (err.type ?? "ERROR").toUpperCase();
                  const text = acctText ? `${title} – ${acctText}` : title;

                  return (
                    <li
                      key={k}
                      role="option"
                      aria-selected={false}
                      tabIndex={0}
                      className={[
                        "hover:bg-muted/60 focus:bg-muted/60 focus:outline-none",
                        "flex cursor-pointer items-start gap-3 px-4 py-2",
                        classes.accent,
                      ].join(" ")}
                      onClick={() => {
                        onSend(text);
                        setOpen(false);
                        if (isUnread)
                          setUnread((prev) => {
                            const next = new Set(prev);
                            next.delete(k);
                            return next;
                          });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          e.currentTarget.click();
                        }
                      }}
                    >
                      <Icon
                        className={`mt-0.5 h-5 w-5 flex-none ${classes.icon}`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-zinc-200">
                            {title}
                          </span>
                          <span
                            className={[
                              "inline-flex items-center gap-1 rounded-full px-2 py-[2px] text-[10px] font-bold",
                              classes.badge,
                            ].join(" ")}
                          >
                            {classes.badgeText}
                          </span>
                          {isUnread && (
                            <span className="inline-block h-2 w-2 rounded-full bg-red-500" />
                          )}
                        </div>
                        {acctText && (
                          <p className="text-muted-foreground mt-1 line-clamp-2 text-xs">
                            {acctText}
                          </p>
                        )}
                        <AccountBadges accounts={accounts} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="text-muted-foreground px-4 py-6 text-center text-xs">
                All clear. You can ask anything to the AI Assistant.
                <div className="mt-3">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 text-xs"
                    onClick={() => {
                      onSend("What can you do?");
                      setOpen(false);
                    }}
                  >
                    Talk with Assistant
                  </Button>
                </div>
              </div>
            )}
          </ScrollArea>
        </PopoverContent>
      </Popover>
    </TooltipProvider>
  );
}
