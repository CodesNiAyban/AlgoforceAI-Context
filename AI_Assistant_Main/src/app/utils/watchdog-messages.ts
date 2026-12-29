// AI_Assistant_Main/src/app/utils/watchdog-messages.ts
// Text-only watchdog client. TTS/audio playback fully removed.
// Still supports optional speech-to-text via /api/speech-to-text.

import { useCallback, useEffect, useRef, useState } from "react";

/* ---------- types ---------- */
export interface ChatMessage {
  id: string;
  from: "user" | "assistant";
  text: string;
  timestamp: string;
  status?: "transcribing" | "thinking";
}

// Kept for API stability with existing UI components.
// Will stay "idle" because we no longer play audio.
export type AudioStatus = "idle" | "loading" | "playing";

export interface UseChatVoiceValue {
  messages: ChatMessage[];
  audioStatus: AudioStatus; // always "idle" now
  sendMessage: (msg: string) => Promise<void>;
  sendAudio: (blob: Blob) => Promise<void>; // optional STT path
  startTranscribing: () => string;
}

/* ---------- helpers ---------- */
type ControlHandler = (key: string, value: unknown) => void;

interface TextEvent {
  type: "text";
  token: string;
}

interface ControlEvent {
  type: "control";
  key: string;
  value: unknown;
}

type DoneEvent = { type: "done" } | { type: "end" } | { type: "close" };

type StreamEvent = TextEvent | ControlEvent | DoneEvent;

/* ---------- Hook ---------- */
export function useChatVoice(
  apiPath = "/api/watchdog",
  opts?: { onControl?: ControlHandler },
): UseChatVoiceValue {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [audioStatus] = useState<AudioStatus>("idle"); // fixed

  const transcribingIdRef = useRef<string | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // No audio device checks, no audio element, no unlock hacks.

  const startTranscribing = useCallback((): string => {
    if (transcribingIdRef.current) return transcribingIdRef.current;
    const id = crypto.randomUUID();
    transcribingIdRef.current = id;
    setMessages((m) => [
      ...m,
      {
        id,
        from: "user",
        text: "",
        timestamp: new Date().toISOString(),
        status: "transcribing",
      },
    ]);
    return id;
  }, []);

  const sendMessage = useCallback(
    async (userText: string) => {
      const trimmed = userText.trim();
      if (!trimmed) return;

      // Insert or replace the transcribing placeholder with the final user message
      const uid = transcribingIdRef.current ?? crypto.randomUUID();
      setMessages((prev) => {
        const userMsg: ChatMessage = {
          id: uid,
          from: "user",
          text: trimmed,
          timestamp: new Date().toISOString(),
        };
        return prev.some((m) => m.id === uid)
          ? prev.map((m) => (m.id === uid ? userMsg : m))
          : [...prev, userMsg];
      });
      transcribingIdRef.current = null;

      // Build history from the latest state (avoid stale closure)
      const prior = messagesRef.current.map(({ from, text }) => ({
        role: from,
        content: text,
      }));
      const history = [...prior, { role: "user", content: trimmed }];

      // Add an assistant "thinking" placeholder
      const aiId = crypto.randomUUID();
      setMessages((prev) => [
        ...prev,
        {
          id: aiId,
          from: "assistant",
          text: "",
          timestamp: new Date().toISOString(),
          status: "thinking",
        },
      ]);

      const res = await fetch(apiPath, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({ message: trimmed, history }),
      });
      if (!res.ok || !res.body) {
        throw new Error(`API ${res.status}`);
      }

      // Robust SSE parsing: tolerate multi-line events, CRLF, comments, event/id/retry fields.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      let buffer = "";
      let acc = "";
      let stop = false;

      const handleText = (token: string): void => {
        acc += token;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === aiId ? { ...m, text: acc, status: undefined } : m,
          ),
        );
      };

      const handleControl = (key: string, value: unknown): void => {
        opts?.onControl?.(key, value);
      };

      const handleDone = (): void => {
        stop = true;
      };

      const applyEvent = (evt: StreamEvent): void => {
        switch (evt.type) {
          case "text":
            handleText(evt.token);
            return;
          case "control":
            handleControl(evt.key, evt.value);
            return;
          case "done":
          case "end":
          case "close":
            handleDone();
            return;
          default: {
            // Exhaustiveness (should be unreachable with StreamEvent)
            const neverEvt: never = evt as never;
            void neverEvt;
          }
        }
      };

      while (!stop) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        // Normalize CRLF
        buffer = buffer.replace(/\r\n/g, "\n");

        let sepIndex = buffer.indexOf("\n\n");
        while (sepIndex !== -1) {
          const block = buffer.slice(0, sepIndex);
          buffer = buffer.slice(sepIndex + 2);
          sepIndex = buffer.indexOf("\n\n");

          const trimmedBlock = block.trim();
          if (!trimmedBlock) continue;

          let eventName: string | undefined;
          const dataLines: string[] = [];

          for (const line of trimmedBlock.split("\n")) {
            if (line.startsWith(":")) continue; // comment/keepalive
            if (line.startsWith("event:")) {
              eventName = line.slice(6).trim();
              continue;
            }
            if (line.startsWith("data:")) {
              // optional single leading space after "data:"
              dataLines.push(line.slice(5).replace(/^\s/, ""));
              continue;
            }
            // ignore id:, retry:, etc.
          }

          const payload = dataLines.join("\n").trim();
          if (!payload) continue;

          // Common sentinels
          if (payload === "[DONE]" || payload === "DONE") {
            handleDone();
            break;
          }

          // Try JSON first; allow raw text when eventName === "text"
          let parsed: StreamEvent | null = null;
          try {
            parsed = JSON.parse(payload) as StreamEvent;
          } catch {
            if (eventName === "text") {
              parsed = { type: "text", token: payload };
            } else {
              // Ignore malformed blocks; do not crash the stream
              continue;
            }
          }

          applyEvent(parsed);
          if (stop) break;
        }
      }
    },
    [apiPath, opts],
  );

  const sendAudio = useCallback(
    async (blob: Blob) => {
      // Optional STT pathway remains: converts mic input to text, then uses sendMessage.
      const id = startTranscribing();
      const form = new FormData();
      form.append("file", blob, "voice.webm");
      try {
        const res = await fetch("/api/speech-to-text", {
          method: "POST",
          body: form,
        });
        const data = (await res.json()) as { text?: string };
        const text = data.text ?? "";
        if (text && /[\p{L}\d]/u.test(text)) {
          await sendMessage(text);
        } else {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === id
                ? { ...m, text: "[Unrecognized speech]", status: undefined }
                : m,
            ),
          );
        }
      } catch {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === id
              ? { ...m, text: "[Error transcribing audio]", status: undefined }
              : m,
          ),
        );
      }
    },
    [sendMessage, startTranscribing],
  );

  return { messages, audioStatus, sendMessage, sendAudio, startTranscribing };
}

/**
 * Preferred alias for clarity post-rename.
 * Lets you migrate imports gradually: `useWatchdog()` defaults to /api/watchdog.
 */
export const useWatchdog = useChatVoice;
