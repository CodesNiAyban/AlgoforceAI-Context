// ================================================================
// components/chat/ChatClient.tsx
// Always-bottom behaviour + optional msg/q highlight
// ================================================================

"use client";

import { addWordHighlight } from "@/app/utils/search-scroll-utils";
import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "@ai-sdk/ui-utils";
import { useSearchParams } from "next/navigation";
import {
  ChangeEvent,
  FormEvent,
  RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { mutate } from "swr";
import {
  forceSidebarUpdate,
  getKey,
  getLatestConversationId,
} from "../SideBarClient";
import ChatInput from "./ChatInput";
import MessageList from "./MessageList";

/* ---------------------------------------------------------------------------
 * Local types
 * ------------------------------------------------------------------------- */
interface ChatMessage {
  id: string;
  from: "user" | "assistant";
  text: string;
  timestamp: string;
}
export type { ChatMessage };

interface ChatClientProps {
  chatId?: string;
  initialMessages?: ChatMessage[];
  onNewChat?: boolean;
  selectedModel?: string;
}

/* ---------------------------------------------------------------------------
 * Helpers
 * ------------------------------------------------------------------------- */
const isUserOrAssistant = (
  m: UIMessage,
): m is UIMessage & { role: "user" | "assistant" } =>
  m.role === "user" || m.role === "assistant";

const nowIso = () => new Date().toISOString();

/* ---------------------------------------------------------------------------
 * Component
 * ------------------------------------------------------------------------- */
export default function ChatClient({
  chatId: initialChatId,
  initialMessages = [],
  onNewChat = false,
  selectedModel,
}: ChatClientProps) {
  /* ---------------- query-params ---------------- */
  const params = useSearchParams();
  const firstNavigationDone = useRef(false); // guard

  /* ---------------- state ---------------- */
  const [chatId, setChatId] = useState<string | undefined>(initialChatId);
  const [creatingChat, setCreatingChat] = useState(false);

  /* ---------------- useChat ---------------- */
  const {
    messages: uiMessages,
    input,
    handleInputChange,
    handleSubmit,
    status,
    stop,
  } = useChat({
    api: "/api/chat",
    streamProtocol: "text",
    initialMessages: initialMessages.map((m) => ({
      id: m.id,
      role: m.from,
      content: m.text,
      timestamp: m.timestamp,
    })),
  });

  const isLoading = status === "submitted" || status === "streaming";

  /* ---------------- normalise ---------------- */
  const chatMessages: ChatMessage[] = useMemo(
    () =>
      uiMessages
        .filter(isUserOrAssistant)
        .map((m) => ({
          id: m.id,
          from: m.role,
          text: m.content,
          timestamp: m.timestamp ?? nowIso(),
        }))
        .filter((m) => m.text.trim() !== ""),
    [uiMessages],
  );

  /* ---------------- refs ---------------- */
  const bottomRef = useRef<HTMLDivElement>(null);

  /* -----------------------------------------------------------------------
   * 1️⃣ First navigation - either jump to id/word or bottom
   * --------------------------------------------------------------------- */
  useLayoutEffect(() => {
    if (firstNavigationDone.current) return;

    const wantedId = params.get("msg");
    const wantedWord = params.get("q")?.toLowerCase() ?? "";

    /* helper to scroll the sentinel */
    const goBottom = (beh: ScrollBehavior) =>
      bottomRef.current?.scrollIntoView({ behavior: beh });

    /* plain route → go straight to bottom */
    if (!wantedId && !wantedWord) {
      goBottom("auto");
      firstNavigationDone.current = true;
      return;
    }

    /* msg / word route → locate, pulse, highlight */
    let attempt = 0;
    const maxAttempts = 20;

    const tryScroll = () => {
      const list = bottomRef.current;
      if (!list) return retry();

      let row: HTMLElement | null = wantedId
        ? (document.getElementById(`msg-${wantedId}`) as HTMLElement | null)
        : null;

      if (!row && wantedWord) {
        const bubbleEls = Array.from(
          list.querySelectorAll("[data-bubble]"),
        ) as HTMLElement[];
        row = bubbleEls
          .find((b) => b.textContent?.toLowerCase().includes(wantedWord))
          ?.closest('[id^="msg-"]') as HTMLElement | null;
      }

      if (!row) return retry();

      row.scrollIntoView({ behavior: "smooth", block: "center" });

      const bubble = row.querySelector("[data-bubble]") as HTMLElement | null;
      const unmark =
        wantedWord && list ? addWordHighlight(list, wantedWord) : () => {};
      bubble?.classList.add("animate-pulse");
      setTimeout(() => {
        bubble?.classList.remove("animate-pulse");
        unmark();
      }, 1800);

      /* clean params */
      const url = new URL(window.location.href);
      url.searchParams.delete("msg");
      url.searchParams.delete("q");
      window.history.replaceState(null, "", url.toString());

      firstNavigationDone.current = true;
    };

    const retry = () => {
      if (attempt++ < maxAttempts)
        setTimeout(() => requestAnimationFrame(tryScroll), 100);
    };

    retry();
  }, [chatMessages, params]);

  /* -----------------------------------------------------------------------
   * 2️⃣ Always scroll when a new message arrives (after first nav done)
   * --------------------------------------------------------------------- */
  const messageCount = chatMessages.length;
  useEffect(() => {
    if (!firstNavigationDone.current) return; // wait for the first nav
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messageCount]);

  /* ---------------- send handler ---------------- */
  const onSend = useCallback(
    async (e?: FormEvent<HTMLFormElement>) => {
      e?.preventDefault();
      if (isLoading) return;

      const model = selectedModel ?? params.get("model") ?? "gpt-4.1";

      let convId = chatId;
      let newChat = false;

      /* create conversation if missing */
      if (!convId && onNewChat) {
        setCreatingChat(true);
        const res = await fetch("/api/conversations/new", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            input: input.trim(),
            title: input.trim().slice(0, 100) || "New chat",
            selectedModel: model,
          }),
        }).catch(() => null);
        setCreatingChat(false);
        if (!res || !res.ok) return console.error("Failed to create chat");

        const { id } = (await res.json()) as { id: string };
        convId = id;
        newChat = true;
        setChatId(id);

        /* optimistic sidebar insert */
        mutate(
          getKey(0, null),
          (
            old: { items: unknown[]; nextCursor: string | null } | undefined,
          ) => ({
            items: [
              {
                id,
                title: input.slice(0, 100),
                createdAt: nowIso(),
                model,
              },
              ...(old?.items ?? []),
            ],
            nextCursor: old?.nextCursor ?? null,
          }),
          false,
        );

        /* fix URL */
        const u = new URL(window.location.href);
        u.pathname = `/chat/${id}`;
        u.searchParams.set("model", model);
        window.history.replaceState(null, "", u.toString());
      }

      /* submit + stream */
      await handleSubmit(e, {
        allowEmptySubmit: false,
        body: { conversationId: convId, model, message: input },
      });

      /* force sidebar refresh */
      if (newChat) {
        await forceSidebarUpdate();
      } else if (getLatestConversationId() !== convId) {
        await forceSidebarUpdate();
      }
    },
    [chatId, handleSubmit, input, isLoading, onNewChat, params, selectedModel],
  );

  /* ---------------- cancel handler ---------------- */
  const onCancel = useCallback(() => stop(), [stop]);

  /* ---------------- render ---------------- */
  return (
    <div className="relative flex h-full flex-col">
      <MessageList
        messages={chatMessages}
        loading={isLoading}
        scrollRef={bottomRef as RefObject<HTMLDivElement>}
      />

      <form onSubmit={onSend} className="w-full">
        <ChatInput
          input={input}
          setInput={(v) =>
            handleInputChange({
              target: { value: v },
            } as ChangeEvent<HTMLTextAreaElement>)
          }
          loading={isLoading}
          onCancel={onCancel}
          onSubmit={onSend}
        />
      </form>

      {creatingChat && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/10 backdrop-blur-sm">
          <div className="text-primary mr-4 h-10 w-10 animate-spin rounded-full border-4 border-current border-t-transparent" />
          Creating chat...
        </div>
      )}
    </div>
  );
}
