// app/watchdog/components/VoiceTextInputBar.tsx
// This component provides a text input bar with voice input capabilities for the Watchdog application
"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Play, Pause, ArrowUp, Mic, MicOff } from "lucide-react";
import { InputWaveform } from "./InputWaveform";
import { Separator } from "@radix-ui/react-separator";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { JSX, useEffect, useRef, useState } from "react";

type Props = {
  onSend: (text: string) => void;
  onVoiceSend: (audio: Blob) => void;
};

type MicStatus = "unknown" | "available" | "unavailable" | "denied";

async function hasAudioInputDevice(): Promise<boolean> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.some((d) => d.kind === "audioinput");
  } catch {
    return false;
  }
}

export function VoiceTextInputBar({ onSend, onVoiceSend }: Props): JSX.Element {
  // Text input (always visible) + keep-focus guard
  const [text, setText] = useState<string>("");
  const inputRef = useRef<HTMLInputElement>(null);

  // Mic availability/permission + explicit mic ON/OFF toggle
  const [micStatus, setMicStatus] = useState<MicStatus>("unknown");
  const [micOn, setMicOn] = useState<boolean>(false); // user toggle

  // Audio state
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);

  // Derived: recording runs only when mic is ON and hardware is available
  const isRecording: boolean = micOn && micStatus === "available";

  // VAD constants
  const MIN_CONSECUTIVE_LOUD_FRAMES = 4;
  const SILENCE_MS = 1500;
  const RAF_FPS = 60;
  const SILENCE_FRAMES = Math.round((SILENCE_MS / 1000) * RAF_FPS);
  const NOISE_FLOOR_SMOOTHING = 0.05;
  const THRESHOLD_MARGIN = 6;

  // Detect mic availability initially and on device changes
  useEffect(() => {
    let mounted = true;

    const check = async (): Promise<void> => {
      try {
        const has = await hasAudioInputDevice();
        if (!mounted) return;
        setMicStatus(has ? "available" : "unavailable");
      } catch {
        if (!mounted) return;
        setMicStatus("unavailable");
      }
    };

    void check();

    if (navigator.mediaDevices?.addEventListener) {
      const handler = (): void => {
        void check();
      };
      navigator.mediaDevices.addEventListener("devicechange", handler);
      return () => {
        mounted = false;
        navigator.mediaDevices.removeEventListener("devicechange", handler);
      };
    }

    return () => {
      mounted = false;
    };
  }, []);

  // Audio pipeline with VAD-style start/stop when isRecording changes
  useEffect(() => {
    let stream: MediaStream | undefined;
    let rafId = 0;

    // Reset pause state whenever recording turns off
    if (!isRecording) {
      setIsPaused(false);
      setAnalyser(null);
    }
    if (!isRecording) {
      return () => {
        if (recorderRef.current?.state === "recording") {
          try {
            recorderRef.current.stop();
          } catch {}
        }
        if (rafId) cancelAnimationFrame(rafId);
        stream?.getTracks().forEach((t) => t.stop());
        audioCtxRef.current?.close();
      };
    }

    // Live when recording
    const loudFrames = { current: 0 };
    const silenceCtr = { current: 0 };
    const speaking = { current: false };
    const sending = { current: false };
    const noiseFloor = { current: 0 };

    (async () => {
      try {
        // double-check device
        const hasInput = await hasAudioInputDevice();
        if (!hasInput) {
          setMicStatus("unavailable");
          setMicOn(false);
          toast.error("No microphone found. Text input only.", {
            duration: 5000,
          });
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        setMicStatus("available");
      } catch {
        setMicStatus("denied");
        setMicOn(false);
        toast.error("Microphone permission denied in browser settings.", {
          duration: 5000,
        });
        return;
      }

      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const src = audioCtx.createMediaStreamSource(stream);
      const analyserNode = audioCtx.createAnalyser();
      analyserNode.fftSize = 2048;
      src.connect(analyserNode);
      setAnalyser(analyserNode);

      const recorder = new MediaRecorder(stream, { mimeType: "audio/webm" });
      const chunks: Blob[] = [];
      recorderRef.current = recorder;

      recorder.ondataavailable = (e: BlobEvent) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onstop = async () => {
        if (!chunks.length || sending.current) return;
        sending.current = true;
        const blob = new Blob(chunks.splice(0), { type: "audio/webm" });
        try {
          await onVoiceSend(blob);
        } finally {
          sending.current = false;
        }
      };

      const buffer = new Uint8Array(analyserNode.fftSize);
      const tick = (): void => {
        analyserNode.getByteTimeDomainData(buffer);
        let sumSq = 0;
        for (const v of buffer) sumSq += (v - 128) ** 2;
        const cur = Math.sqrt(sumSq / buffer.length);

        if (!speaking.current) {
          noiseFloor.current =
            NOISE_FLOOR_SMOOTHING * cur +
            (1 - NOISE_FLOOR_SMOOTHING) * noiseFloor.current;
        }

        const threshold = noiseFloor.current + THRESHOLD_MARGIN;
        if (cur > threshold) {
          if (++loudFrames.current >= MIN_CONSECUTIVE_LOUD_FRAMES) {
            silenceCtr.current = 0;
            if (!speaking.current && recorder.state === "inactive") {
              speaking.current = true;
              recorder.start();
            }
          }
        } else {
          loudFrames.current = 0;
          if (
            speaking.current &&
            ++silenceCtr.current > SILENCE_FRAMES &&
            recorder.state === "recording"
          ) {
            speaking.current = false;
            recorder.stop();
          }
        }

        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
    })();

    return () => {
      if (recorderRef.current?.state === "recording") {
        try {
          recorderRef.current.stop();
        } catch {}
      }
      if (rafId) cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
      audioCtxRef.current?.close();
    };
  }, [SILENCE_FRAMES, isRecording, onVoiceSend]);

  // Pause/resume when paused state changes (only meaningful if recording)
  useEffect(() => {
    const rec = recorderRef.current;
    if (!rec) return;
    if (isPaused && rec.state === "recording") rec.pause();
    else if (!isPaused && rec.state === "paused") rec.resume();
  }, [isPaused]);

  // Keep input focus stable (guards against popovers/focus traps)
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const handleBlur = (): void => {
      const next = document.activeElement as HTMLElement | null;
      const isFocusGuard = !!next?.getAttribute("data-radix-focus-guard");
      if (!next || isFocusGuard) {
        requestAnimationFrame(() => {
          el.focus();
          try {
            const len = el.value.length;
            el.setSelectionRange(len, len);
          } catch {}
        });
      }
    };
    el.addEventListener("blur", handleBlur);
    return () => el.removeEventListener("blur", handleBlur);
  }, []);

  const handleSendText = (): void => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setText("");
    inputRef.current?.focus();
  };

  const toggleMic = (): void => {
    if (micStatus === "unavailable" || micStatus === "denied") return;
    setMicOn((v) => !v);
    setIsPaused(false);
  };

  // Mic button state + tooltip
  const micDisabled: boolean =
    micStatus === "unavailable" || micStatus === "denied";
  const micTooltip: string =
    micStatus === "denied"
      ? "Microphone permission denied in browser settings."
      : micStatus === "unavailable"
        ? "No microphone detected."
        : micStatus === "unknown"
          ? "Checking microphone..."
          : micOn
            ? "Turn microphone off"
            : "Turn microphone on";

  return (
    <div className="w-full" data-chat-input>
      {/* Row aligned with ChatPanel footer */}
      <div className="flex items-center gap-2">
        <Input
          ref={inputRef}
          placeholder="Enter your message…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleSendText()}
        />
        <Button
          size="icon"
          variant="outline"
          onClick={handleSendText}
          disabled={!text.trim()}
          aria-label="Send"
        >
          <ArrowUp className="h-4 w-4" />
        </Button>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant={micOn ? "default" : "outline"}
              onClick={toggleMic}
              disabled={micDisabled}
              aria-label={micOn ? "Turn microphone off" : "Turn microphone on"}
              className="ml-1"
            >
              {micOn ? (
                <Mic className="h-4 w-4" />
              ) : (
                <MicOff className="h-4 w-4" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">{micTooltip}</TooltipContent>
        </Tooltip>
      </div>

      {/* Animated voice panel shows only when mic is ON */}
      <AnimatePresence initial={false}>
        {micOn && (
          <motion.div
            key="voice-panel"
            initial={{ opacity: 0, height: 0, y: -4 }}
            animate={{ opacity: 1, height: "auto", y: 0 }}
            exit={{ opacity: 0, height: 0, y: -4 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
          >
            <Separator className="my-2" />
            <div className="flex items-center justify-between">
              <motion.div
                initial={{ opacity: 0.6, scale: 0.98 }}
                animate={{
                  opacity: isRecording && !isPaused ? 1 : 0.8,
                  scale: isRecording && !isPaused ? 1 : 0.995,
                }}
                transition={{ duration: 0.18 }}
                className="flex-1"
              >
                <InputWaveform
                  analyser={analyser}
                  isActive={isRecording && !isPaused}
                />
              </motion.div>

              <div className="ml-2 flex items-center gap-2">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={() => setIsPaused((v) => !v)}
                      disabled={!isRecording}
                      aria-label={
                        isPaused ? "Resume recording" : "Pause recording"
                      }
                    >
                      {isPaused ? (
                        <Play className="h-4 w-4" />
                      ) : (
                        <Pause className="h-4 w-4" />
                      )}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    {isRecording
                      ? isPaused
                        ? "Resume recording"
                        : "Pause recording"
                      : "Mic needed"}
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
