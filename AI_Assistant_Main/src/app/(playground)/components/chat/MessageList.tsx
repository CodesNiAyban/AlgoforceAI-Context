// ================================================================
// components/chat/MessageList.tsx
// Adds id="msg-<id>" and data-bubble for search-highlighting
// ================================================================

"use client";

import { useMemo } from "react";
import { Bot } from "lucide-react";
import MessageBubble from "./MessageBubble";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

/* ---------------------------------------------------------------------------
 * Local types
 * ------------------------------------------------------------------------- */
interface ChatMessage {
  id: string;
  from: "user" | "assistant";
  text: string;
  timestamp: string;
}

interface Props {
  messages: ChatMessage[];
  loading: boolean;
  /* This ref must point to the *bottom sentinel* so ChatClient
     can scrollIntoView on it. */
  scrollRef: React.RefObject<HTMLDivElement>;
}

/* ---------------------------------------------------------------------------
 * Component
 * ------------------------------------------------------------------------- */
export default function MessageList({ messages, loading, scrollRef }: Props) {
  const visible = useMemo(
    () => messages.filter((m) => m.text.trim() !== ""),
    [messages],
  );

  /* -------- group by date heading -------- */
  const sections = useMemo(() => {
    const ONE_DAY = 86_400_000;
    const today = Date.now();

    const fmt = (ts: number) => {
      const delta = today - ts;
      if (delta < ONE_DAY) return "Today";
      if (delta < ONE_DAY * 2) return "Yesterday";
      return new Date(ts).toLocaleDateString(undefined, {
        month: "long",
        day: "numeric",
        year: "numeric",
      });
    };

    const out: { title: string; msgs: ChatMessage[] }[] = [];
    visible.forEach((m) => {
      const title = fmt(Date.parse(m.timestamp));
      const last = out[out.length - 1];
      if (!last || last.title !== title) out.push({ title, msgs: [m] });
      else last.msgs.push(m);
    });
    return out;
  }, [visible]);

  /* -------- empty state -------- */
  if (visible.length === 0) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center px-4 py-6">
        <Bot className="text-muted-foreground mb-2 h-10 w-10" />
        <h2 className="text-foreground text-lg font-semibold">
          Welcome to AlgoForce AI
        </h2>
        <p className="text-muted-foreground mt-1 text-center text-sm">
          Ask anything on what can I do to get started.
        </p>

        {/* bottom sentinel even in empty state */}
        <div ref={scrollRef} />
      </main>
    );
  }

  const nowIso = () => new Date().toISOString();

  /* -------- main list -------- */
  return (
    <main className="flex-1 overflow-auto px-4 py-6 pb-70">
      <div className="mx-auto max-w-[1000px] space-y-4">
        {sections.map(({ title, msgs }) => (
          <div key={title}>
            {/* date heading */}
            <div className="my-4 flex flex-col items-center">
              <span className="bg-background text-muted-foreground px-3 text-sm">
                {title}
              </span>
              <Separator className="mt-2 w-full" />
            </div>

            {msgs.map((m, idx) => (
              <div
                id={`msg-${m.id}`} //  ← anchor for scroll-into-view
                key={m.id}
                className={cn(
                  "flex min-w-0 items-start rounded-lg",
                  m.from === "user" ? "justify-end" : "justify-start",
                )}
              >
                {m.from === "assistant" && (
                  <Bot className="text-foreground mr-2 h-5 w-5 flex-shrink-0" />
                )}
                <MessageBubble
                  data-bubble //  ← for highlightAll / addWordHighlight
                  from={m.from}
                  markdown={m.text}
                  timestamp={m.timestamp}
                  isPlaying={false}
                  onPlay={() => {}}
                  onStop={() => {}}
                  thinking={
                    loading && idx === msgs.length - 1 && m.from === "assistant"
                  }
                />
              </div>
            ))}
          </div>
        ))}

        {/* assistant-typing placeholder */}
        {loading && messages[messages.length - 1]?.from === "user" && (
          <div className="flex items-start justify-start">
            <Bot className="text-foreground mr-2 h-5 w-5 flex-shrink-0" />
            <MessageBubble
              data-bubble
              from="assistant"
              markdown=""
              timestamp={nowIso()}
              isPlaying={false}
              onPlay={() => {}}
              onStop={() => {}}
              thinking={true}
            />
          </div>
        )}

        {/* bottom sentinel */}
        <div ref={scrollRef} />
      </div>
    </main>
  );
}
