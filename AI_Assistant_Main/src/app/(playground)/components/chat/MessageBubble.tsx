// MessageBubble.tsx
"use client";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge, BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Copy, Loader2, Square, Volume2 } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import JsonTable from "./JsonTable";
import React from "react";

/* ───────────────────────── helpers ───────────────────────── */

type Seg = { kind: "json" | "steps" | "ai" | "md"; data: string };

const safeJson = (txt: string) => {
  try {
    return JSON.stringify(JSON.parse(txt), null, 2);
  } catch {
    return null;
  }
};

function split(md: string): Seg[] {
  const re = /<\|(json|steps|ai)\|>|<\|end\|>/gi;
  const segs: Seg[] = [];
  let lastIdx = 0;
  let buf = "";
  let kind: Seg["kind"] = "md";
  let m: RegExpExecArray | null;

  while ((m = re.exec(md))) {
    buf += md.slice(lastIdx, m.index);

    if (m[0].toLowerCase() === "<|end|>") {
      segs.push({ kind, data: buf.trimEnd() });
      buf = "";
      kind = "md";
    } else {
      if (kind === "md" && buf) segs.push({ kind: "md", data: buf });
      buf = "";
      kind = m[1] as Seg["kind"];
    }
    lastIdx = m.index + m[0].length;
  }
  buf += md.slice(lastIdx);
  if (buf) segs.push({ kind, data: buf });

  return segs.map((s) =>
    s.kind === "json"
      ? { kind: "json", data: safeJson(s.data.trim()) ?? s.data.trim() }
      : s,
  );
}

/* ─────────── indicators ─────────── */
const TypingDots = () => (
  <span className="inline-flex items-center gap-1">
    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.2s]" />
    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.1s]" />
    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current" />
  </span>
);

const InlinePulsingDot = () => (
  <span className="ml-2 inline-block h-2 w-2 animate-ping rounded-full bg-current" />
);

/* ─────────── log lines ─────────── */
const tagLine = (
  l: string,
  showDot: boolean,
  hideTime: boolean = false, // ← NEW
) => {
  /* extract level, time, message … (unchanged) */
  const level = l.match(/\[(ERROR|WARN|INFO|DEBUG)\]/)?.[1] as
    | "ERROR"
    | "WARN"
    | "INFO"
    | "DEBUG"
    | undefined;

  const tsRaw = l.match(/\(([^)]+)\)/)?.[1];
  const tsDate = tsRaw ? new Date(tsRaw) : undefined;
  const tsShort = tsDate
    ? tsDate.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    : "";
  const tsFull = tsDate ? tsDate.toLocaleString() : "";

  const message = l
    .replace(/\[[A-Z]+\]\s*/, "")
    .replace(/\([^)]*\)\s*/, "")
    .trim();

  const badgeVariant: Record<
    "ERROR" | "WARN" | "INFO" | "DEBUG",
    BadgeProps["variant"]
  > = {
    ERROR: "destructive",
    WARN: "secondary",
    INFO: "outline",
    DEBUG: "default",
  };

  return (
    <div className="flex items-start gap-2 py-1 text-[11px] leading-tight">
      {/* level badge */}
      {level && (
        <Badge
          variant={badgeVariant[level]}
          className="px-1.5 py-0.5 text-[10px]"
        >
          {level}
        </Badge>
      )}

      {/* short time (invisible if repeat) */}
      {tsDate && (
        <Tooltip>
          <TooltipTrigger asChild>
            <time
              dateTime={tsDate.toISOString()}
              className={cn(
                "inline-flex cursor-help items-center justify-center rounded-md border px-2 py-0.5 font-mono",
                hideTime && "invisible", // ← hide but keep width
              )}
            >
              {tsShort}
            </time>
          </TooltipTrigger>
          <TooltipContent side="top">{tsFull}</TooltipContent>
        </Tooltip>
      )}

      {/* message */}
      <span className="flex items-center break-words whitespace-pre-wrap">
        {message}
        {showDot && <InlinePulsingDot />}
      </span>
    </div>
  );
};

/* ─────────── AI block ─────────── */
const AiBlock = ({ text, showDot }: { text: string; showDot: boolean }) => (
  <div className="w-full">
    <div className="bg-accent text-accent-foreground rounded-t-md px-2 py-1 text-xs font-semibold tracking-wide">
      AI Response
    </div>
    <pre className="bg-muted/20 max-h-[60vh] overflow-x-auto p-4 font-mono text-sm whitespace-pre-wrap shadow-inner">
      {text}
      {showDot && <InlinePulsingDot />}
    </pre>
  </div>
);

/* ───────────────────────── component ───────────────────────── */

export interface MessageBubbleProps {
  from: "user" | "assistant";
  markdown: string;
  timestamp: string;
  isPlaying: boolean;
  isAudioLoading?: boolean;
  onPlay: (plain: string) => void;
  onStop: () => void;
  thinking?: boolean;
}

export default function MessageBubble(p: MessageBubbleProps) {
  const {
    from,
    markdown,
    timestamp,
    isPlaying,
    isAudioLoading = false,
    onPlay,
    onStop,
    thinking = false,
  } = p;

  const segs = useMemo(() => split(markdown), [markdown]);
  const stepsStillOpen = useMemo(() => {
    const opens = markdown.match(/<\|steps\|>/g)?.length ?? 0;
    const closes = markdown.match(/<\|end\|>/g)?.length ?? 0;
    return opens > closes;
  }, [markdown]);

  const openStepsIdx = useMemo(() => {
    if (!stepsStillOpen) return -1;
    for (let i = segs.length - 1; i >= 0; --i)
      if (segs[i].kind === "steps") return i;
    return -1;
  }, [stepsStillOpen, segs]);

  /* bubble-level copy / tts */
  const [copied, setCopied] = useState(false);
  const copyBubble = useCallback(async () => {
    await navigator.clipboard.writeText(markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  }, [markdown]);
  const play = () => (isPlaying ? onStop() : onPlay(markdown));

  /* time */
  const time = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(timestamp));

  /* ───────────────────────── render ───────────────────────── */

  const stepsCount = segs.filter((s) => s.kind === "steps").length;

  return (
    <div
      className={cn(
        "group flex flex-col",
        from === "user" ? "items-end" : "items-start",
      )}
      data-bubble
    >
      {/* bubble */}
      <div
        className={cn(
          "max-w-auto sm:max-w-[50vw]",
          "rounded-lg px-4 py-2 leading-snug break-words whitespace-pre-wrap shadow-md",
          from === "user"
            ? "bg-primary text-secondary"
            : "bg-card text-card-foreground",
        )}
      >
        {markdown.trim().length === 0 ? (
          thinking && (
            <div className="flex items-center gap-2 text-sm opacity-60">
              <span>Thinking</span>
              <TypingDots />
            </div>
          )
        ) : (
          <>
            {segs.map((s, i) => {
              const isLastSeg = i === segs.length - 1;
              const inlineDot =
                thinking &&
                isLastSeg &&
                ["ai", "json", "steps"].includes(s.kind);

              /* ───── markdown ───── */
              if (s.kind === "md") {
                return (
                  <ReactMarkdown key={i} rehypePlugins={[rehypeRaw]}>
                    {s.data}
                  </ReactMarkdown>
                );
              }

              /* ───── ai ───── */
              if (s.kind === "ai") {
                return <AiBlock key={i} text={s.data} showDot={inlineDot} />;
              }

              /* ───── json ───── */
              if (s.kind === "json") {
                return (
                  <div
                    key={i}
                    className="relative my-2 inline-flex max-w-full flex-col gap-1"
                  >
                    <div className="bg-background max-h-[45vh] overflow-auto rounded-md border shadow-sm">
                      <JsonTable data={JSON.parse(s.data)} />
                    </div>

                    {inlineDot && <InlinePulsingDot />}
                  </div>
                );
              }

              /* ───── steps / logs ───── */
              const isStreamingSeg = stepsStillOpen && i === openStepsIdx;
              const label =
                stepsCount === 1
                  ? "Internal Logs"
                  : i === 0
                    ? "Pre-Execution Logs"
                    : "Tool Execution Logs";

              const lines = s.data.split("\n").filter(Boolean);
              const lastIdx = lines.length - 1;

              return (
                <Accordion
                  key={i}
                  type="single"
                  collapsible
                  className="my-2 w-full"
                  defaultValue={isStreamingSeg ? label : undefined}
                  value={isStreamingSeg ? label : undefined}
                >
                  <AccordionItem value={label} className="rounded-md border">
                    <AccordionTrigger className="px-2 py-1 text-[13px]">
                      {label}
                    </AccordionTrigger>
                    <AccordionContent className="px-2 py-1">
                      {(() => {
                        let prevShort = ""; // remember previous HH:MM
                        return lines.map((l, k) => {
                          const m = l.match(/\(([^)]+)\)/)?.[1];
                          const curShort = m
                            ? new Date(m).toLocaleTimeString("en-GB", {
                                hour: "2-digit",
                                minute: "2-digit",
                              })
                            : "";
                          const hide = curShort === prevShort; // same as last → hide
                          if (curShort) prevShort = curShort;

                          return (
                            <React.Fragment key={k}>
                              {tagLine(l, inlineDot && k === lastIdx, hide)}
                            </React.Fragment>
                          );
                        });
                      })()}
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              );
            })}
          </>
        )}
      </div>

      {/* footer */}
      <div className="mt-1 flex w-full items-center justify-between text-sm opacity-0 transition-opacity group-hover:opacity-100">
        <time className="text-muted-foreground" dateTime={timestamp}>
          {time}
        </time>
        <div className="flex items-center space-x-1">
          {/* audio */}
          {isAudioLoading ? (
            <div className="bg-muted flex h-8 w-8 items-center justify-center rounded-full">
              <Loader2 className="text-muted-foreground animate-spin" />
            </div>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant={isPlaying ? "destructive" : "ghost"}
                  className="h-8 w-8 rounded-full"
                  onClick={play}
                  aria-label={isPlaying ? "Stop audio" : "Play audio"}
                >
                  {isPlaying ? (
                    <Square className="h-4 w-4" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">
                {isPlaying ? "Stop" : "Play"}
              </TooltipContent>
            </Tooltip>
          )}

          {/* copy entire bubble */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8 rounded-full"
                onClick={copyBubble}
                aria-label="Copy message"
              >
                <Copy className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {copied ? "Copied!" : "Copy text"}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
