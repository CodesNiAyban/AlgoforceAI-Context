"use client";

import { useEffect, useRef, useState, KeyboardEvent, useCallback } from "react";
import { Mic, ArrowUp, Square } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useSidebar } from "@/components/ui/sidebar";
import VoiceToText from "./VoiceToText";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/* ────────────────────────── types ────────────────────────── */
interface ChatInputProps {
  input: string;
  setInput: (val: string) => void;
  loading: boolean;
  onSubmit?: () => void;
  onCancel?: () => void;
  disabled?: boolean;
}

/* ───────────────────────── constants ────────────────────────── */
const MAX_LINES = 9;

/* ───────────────────────── component ───────────────────────── */
export default function ChatInput({
  input,
  setInput,
  loading,
  onSubmit,
  onCancel,
  disabled = false,
}: ChatInputProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // const initialHandled = useRef(false);

  const [initialMsg, setinitialMsg] = useState("");
  const pathname = usePathname();
  useEffect(() => {
    function removeParams(keys: string[]) {
      // Next’s searchParams is read-only; clone it first
      const params = new URLSearchParams(searchParams.toString());
      keys.forEach((k) => params.delete(k));

      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }

    const init = searchParams.get("initial");
    if (!init) return;
    if (init){
      setinitialMsg(init);
      setInput(initialMsg);
      removeParams(["initial"])
    }
    // router.replace("/watchdog", { scroll: false });
  }, [searchParams, router, setInput, initialMsg, pathname]);

  const { state: sidebarState, isMobile } = useSidebar();
  const leftOffset = isMobile
    ? 0
    : `var(${sidebarState === "expanded" ? "--sidebar-width" : "--sidebar-width-icon"})`;

  const textRef = useRef<HTMLTextAreaElement>(null);
  const [isRecording, setIsRecording] = useState(false);

  /* auto-height with max lines + scroll */
  useEffect(() => {
    const ta = textRef.current;
    if (!ta) return;

    // Reset height so it shrinks when text is deleted
    ta.style.height = "auto";

    // Derive the pixel height of a single line
    const lineHeight =
      parseFloat(getComputedStyle(ta).lineHeight) || ta.scrollHeight / ta.rows;

    const maxHeight = lineHeight * MAX_LINES;

    // Calculate new height and apply overflow if needed
    const newHeight = Math.min(ta.scrollHeight, maxHeight);
    ta.style.height = `${newHeight}px`;
    ta.style.overflowY = ta.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [input]);

  /* enter = send */
  const onKey = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (input.trim() && !disabled) textRef.current?.form?.requestSubmit();
      }
    },
    [input, disabled],
  );

  /* mic toggle */
  const toggleMic = () => {
    if (disabled) return;
    setIsRecording((p) => !p);
    window.navigator.vibrate?.(30);
  };
  const handleTranscriptChange = (t: string) => !disabled && setInput(t);

  const empty = input.trim() === "" && initialMsg === "";
  // const empty = input.trim() === "";

  /* ───────────────────────── JSX ───────────────────────── */
  return (
    <div
      className="fixed bottom-4 z-50 p-2 transition-[left,width] duration-200"
      style={{
        left: leftOffset,
        width: isMobile ? "100%" : `calc(100% - ${leftOffset})`,
      }}
    >
      <div className="bg-card/70 supports-[backdrop-filter]:bg-card/60 border-border mx-auto flex max-w-3xl items-end rounded-3xl border p-4 shadow-lg ring-1 ring-black/10 backdrop-blur">
        {/* textarea wrapper with inner shadow */}
        <div className="flex-1 rounded-xl px-3 shadow-inner">
          <textarea
            ref={textRef}
            rows={1}
            disabled={loading}
            placeholder={
              loading
                ? "Generating response…"
                : isRecording
                  ? undefined
                  : "Ask anything…"
            }
            value={input}
            onChange={(e) => !loading && setInput(e.target.value)}
            onKeyDown={onKey}
            spellCheck
            className="text-foreground placeholder:text-muted-foreground w-full resize-none bg-transparent focus:outline-none"
          />

          {isRecording && (
            <VoiceToText
              onTranscriptChange={handleTranscriptChange}
              isRecording={isRecording}
              onAutoSend={onSubmit}
              onSilence={() => setIsRecording(false)}
            />
          )}
        </div>

        {/* buttons */}
        <div className="flex items-end space-x-2">
          {/* mic */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon"
                type="button"
                variant={isRecording ? "destructive" : "outline"}
                disabled={disabled || loading}
                aria-label={
                  isRecording ? "Stop voice input" : "Start voice input"
                }
                onClick={toggleMic}
              >
                <Mic className="h-5 w-5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {isRecording ? "Stop voice input" : "Start voice input"}
            </TooltipContent>
          </Tooltip>

          {/* send / stop */}
          {loading ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon"
                  variant="destructive"
                  aria-label="Stop response"
                  disabled={disabled}
                  onClick={() => {
                    onCancel?.();
                    window.navigator.vibrate?.(30);
                  }}
                >
                  <Square className="h-6 w-6" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">Stop response</TooltipContent>
            </Tooltip>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon"
                  variant="default"
                  aria-label="Send message"
                  disabled={disabled || empty}
                  onClick={() => {
                    onSubmit?.();
                    window.navigator.vibrate?.(30);
                  }}
                >
                  <ArrowUp className="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">Send message</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>
    </div>
  );
}
