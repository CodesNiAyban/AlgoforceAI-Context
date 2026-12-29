"use client";

import * as React from "react";
import { Bot, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { useChatVoice } from "@/app/utils/watchdog-messages";
import { VoiceTextInputBar } from "./VoiceTextInputBar";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";

export interface InsertPayload {
  text: string;
  auto?: boolean;
}

interface Props {
  registerInsert?: (fn: (payload: InsertPayload) => void) => void;
}

/* deterministic time */
const TIME_FMT = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Asia/Manila",
});
const f = (ts: unknown): string => {
  if (typeof ts === "number") return TIME_FMT.format(ts);
  if (typeof ts === "string") {
    const d = Date.parse(ts);
    if (!Number.isNaN(d)) return TIME_FMT.format(d);
  }
  return "—";
};

/* Small, dependency-free typing dots */
const TypingDots: React.FC = () => (
  <span className="inline-flex items-center gap-1 align-middle">
    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.2s]" />
    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.1s]" />
    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current" />
  </span>
);

/* ---------------- linkify helper ---------------- */
function linkify(text: string): React.ReactNode[] {
  // no /g to avoid lastIndex side effects in .test()
  const URL_RE = /(https?:\/\/[^\s]+)/;

  return text.split(/\n/).flatMap((line, lineIdx) => {
    const parts = line.split(URL_RE);

    const nodes = parts.map((part, idx) => {
      if (URL_RE.test(part)) {
        return (
          <a
            key={`url-${lineIdx}-${idx}`}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-blue-400 underline hover:text-blue-300"
          >
            {part}
          </a>
        );
      }
      return (
        <React.Fragment key={`txt-${lineIdx}-${idx}`}>{part}</React.Fragment>
      );
    });

    return lineIdx < text.split(/\n/).length - 1
      ? [...nodes, <br key={`br-${lineIdx}`} />]
      : nodes;
  });
}
/* ------------------------------------------------ */

export const AssistantChatPanel: React.FC<Props> = ({ registerInsert }) => {
  const { messages, sendMessage, sendAudio } = useChatVoice("/api/watchdog");

  /* collapsible open state — deterministic on SSR; persisted after mount */
  const [open, setOpen] = React.useState<boolean>(true);
  React.useEffect(() => {
    const raw = window.localStorage.getItem("wdg.assistant.open");
    if (raw != null) setOpen(raw !== "0");
  }, []);
  React.useEffect(() => {
    window.localStorage.setItem("wdg.assistant.open", open ? "1" : "0");
  }, [open]);

  /* scroll container */
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const scrollToBottom = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    });
  }, []);

  /* auto-scroll on new messages (only when visible) */
  React.useEffect(() => {
    if (open) scrollToBottom();
  }, [messages.length, open, scrollToBottom]);

  /* also scroll when opening */
  React.useEffect(() => {
    if (open) scrollToBottom();
  }, [open, scrollToBottom]);

  /* keep autoscrolling while last assistant message streams */
  const lastTextRef = React.useRef<string>("");
  React.useEffect(() => {
    const last = messages[messages.length - 1]?.text ?? "";
    if (open && last !== lastTextRef.current) {
      lastTextRef.current = last;
      scrollToBottom();
    }
  }, [messages, open, scrollToBottom]);

  /* bridge: allow external inserts; auto-open when p.auto === true */
  React.useLayoutEffect(() => {
    if (!registerInsert) return;
    registerInsert(async (p) => {
      const txt = (p?.text ?? "").trim();
      if (p?.auto) setOpen(true);
      if (txt) await sendMessage(txt);
    });
  }, [registerInsert, sendMessage]);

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
      {/* Header when collapsed */}
      {!open && (
        <div className="flex items-center gap-2">
          <div className="ml-2 text-[12px] font-semibold tracking-wide text-zinc-400">
            ASSISTANT CHAT
          </div>
          <div className="ml-auto">
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="text-zinc-300 hover:text-zinc-100"
              >
                <ChevronDown className="h-4 w-4" />
                Show
              </Button>
            </CollapsibleTrigger>
          </div>
        </div>
      )}

      <CollapsibleContent className="flex min-h-0 flex-1 flex-col">
        {/* Header when open */}
        <div className="flex items-center gap-2">
          <div className="ml-2 text-[12px] font-semibold tracking-wide text-zinc-400">
            ASSISTANT CHAT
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

        {/* messages */}
        <div
          ref={scrollRef}
          className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-zinc-800/80 bg-zinc-950/50 p-4"
        >
          <div className="mx-auto flex w-full max-w-[min(84ch,100%)] flex-col gap-3 sm:gap-4">
            {messages.map((m, i) => {
              const you = m.from === "user";
              const isLast = i === messages.length - 1;
              const showThinking =
                !you &&
                (Boolean((m as { streaming?: boolean }).streaming) ||
                  (isLast && (m.text ?? "").trim().length === 0));

              return (
                <div
                  key={m.id}
                  className={cn(
                    "flex items-start gap-3",
                    you ? "justify-end" : "justify-start",
                  )}
                >
                  {!you && (
                    <div className="mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-800/80 ring-1 ring-zinc-700">
                      <Bot className="h-4 w-4 text-zinc-200" />
                    </div>
                  )}

                  <div
                    className={cn(
                      "max-w-[92%] overflow-hidden rounded-2xl px-4 py-3 break-words shadow-sm sm:max-w-[82%] lg:max-w-[70%]",
                      you
                        ? "bg-zinc-200 text-zinc-900"
                        : "bg-zinc-800/80 text-zinc-100 ring-1 ring-zinc-700",
                    )}
                  >
                    <div className="mb-1 flex items-center gap-2 text-[10px] tracking-wide uppercase sm:text-[11px]">
                      <span
                        className={cn(
                          "font-semibold",
                          you ? "text-zinc-700" : "text-zinc-400",
                        )}
                      >
                        {you ? "You" : "Assistant"}
                      </span>
                      <span className="text-zinc-500">•</span>
                      <span
                        className={cn(you ? "text-zinc-600" : "text-zinc-400")}
                        suppressHydrationWarning
                      >
                        {f(m.timestamp)}
                      </span>
                    </div>

                    {/* Bubble content */}
                    {showThinking ? (
                      <div className="text-left text-[13px] leading-6 sm:text-[14px] sm:leading-7">
                        <div className="flex items-center gap-2 text-sm opacity-60">
                          <span>Thinking</span>
                          <TypingDots />
                        </div>
                      </div>
                    ) : (
                      <div className="text-left text-[13px] leading-6 break-all whitespace-pre-wrap sm:text-[14px] sm:leading-7">
                        {linkify(m.text ?? "")}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {!messages.length && (
              <div className="text-center text-xs text-zinc-500">
                Start a conversation…
              </div>
            )}
          </div>
        </div>

        {/* input (only visible when open) */}
        <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/70 p-3">
          <VoiceTextInputBar
            onSend={async (t) => {
              const txt = t.trim();
              if (txt) await sendMessage(txt);
            }}
            onVoiceSend={async (blob) => {
              await sendAudio(blob);
            }}
          />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
};
