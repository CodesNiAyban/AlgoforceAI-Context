import { cn } from "@/lib/utils";
import { useUser } from "@clerk/nextjs";
import { Message } from "ai";
import { useChat } from "@ai-sdk/react";
import { Bot, Trash, XCircle } from "lucide-react";
import Image from "next/image";
import React, { useEffect, useRef } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

interface AIChatBoxProps {
  open: boolean;
  onClose: () => void;
}

export default function AIChatBox({ open, onClose }: AIChatBoxProps) {
  const {
    messages,
    input,
    handleInputChange,
    handleSubmit,
    setMessages,
    isLoading,
    error,
  } = useChat({
    api: "/api/chat",
    streamProtocol: "text",
  });

  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Local input state to control input value and reset after send
  const [localInput, setLocalInput] = React.useState("");

  // Keep localInput in sync with useChat input
  useEffect(() => {
    setLocalInput(input);
  }, [input]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    }
  }, [open]);

  const lastMessageIsUser = messages[messages.length - 1]?.role === "user";

  // Custom onSend handler like ChatClient
  const onSend = React.useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (!localInput.trim() || isLoading) return;
      // Use handleSubmit from useChat, but pass the event and let it handle the rest
      handleSubmit(e, {
        allowEmptySubmit: false,
        body: {
          conversationId: "test-conversation",
        },
      });
      setLocalInput("");
    },
    [localInput, isLoading, handleSubmit],
  );

  // Clear chat handler
  const onClear = React.useCallback(() => {
    setMessages([]);
    setLocalInput("");
  }, [setMessages]);

  return (
    <div
      className={cn(
        "right-0 bottom-0 z-10 w-full max-w-[500px] p-1 xl:right-36",
        open ? "fixed" : "hidden",
      )}
    >
      <div className="bg-background flex h-[600px] flex-col rounded border p-1 shadow-xl">
        <button onClick={onClose} className="m-2 ms-auto block">
          <XCircle size={30} />
        </button>
        <div className="mt-3 h-full overflow-y-auto px-3" ref={scrollRef}>
          {messages.map((message) => (
            <ChatMessage message={message} key={message.id} />
          ))}
          {isLoading && lastMessageIsUser && (
            <ChatMessage
              message={{
                role: "assistant",
                content: "Thinking...",
              }}
            />
          )}
          {error && (
            <ChatMessage
              message={{
                role: "assistant",
                content: "Something went wrong. Please try again.",
              }}
            />
          )}
          {!error && messages.length === 0 && (
            <div className="flex h-full items-center justify-center gap-3">
              <Bot />
              Ask the AI a question about Algoforce
            </div>
          )}
        </div>
        <form onSubmit={onSend} className="m-3 flex gap-1">
          <Button
            title="Clear chat"
            variant="outline"
            size="icon"
            className="shrink-0"
            type="button"
            onClick={onClear}
            disabled={isLoading}
          >
            <Trash />
          </Button>
          <Input
            value={localInput}
            onChange={(e) => {
              setLocalInput(e.target.value);
              handleInputChange(e);
            }}
            placeholder="Say something..."
            ref={inputRef}
            disabled={isLoading}
          />
          <Button type="submit" disabled={isLoading || !localInput.trim()}>
            Send
          </Button>
        </form>
      </div>
    </div>
  );
}

function ChatMessage({
  message: { role, content },
}: {
  message: Pick<Message, "role" | "content">;
}) {
  const { user } = useUser();

  const isAiMessage = role === "assistant";

  return (
    <div
      className={cn(
        "mb-3 flex items-center",
        isAiMessage ? "me-5 justify-start" : "ms-5 justify-end",
      )}
    >
      {isAiMessage && <Bot className="mr-2 shrink-0" />}
      <p
        className={cn(
          "rounded-md border px-3 py-2 whitespace-pre-line",
          isAiMessage ? "bg-background" : "bg-primary text-primary-foreground",
        )}
      >
        {content}
      </p>
      {!isAiMessage && user?.imageUrl && (
        <Image
          src={user.imageUrl}
          alt="User image"
          width={100}
          height={100}
          className="ml-2 h-10 w-10 rounded-full object-cover"
        />
      )}
    </div>
  );
}
