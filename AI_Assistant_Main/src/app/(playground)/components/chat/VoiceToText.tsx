"use client";

import { contextDictionary } from "@/app/utils/contextDictionary";
import { useEffect, useRef, useState, useCallback } from "react";
import SpeechRecognition, {
  useSpeechRecognition,
} from "react-speech-recognition";

interface VoiceToTextProps {
  onTranscriptChange?: (text: string) => void;
  isRecording: boolean;
  onAutoSend?: () => void;
  onSilence?: () => void;
}

export default function VoiceToText({
  onTranscriptChange,
  isRecording,
  onAutoSend,
  onSilence,
}: VoiceToTextProps) {
  const silenceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showWave, setShowWave] = useState(true);
  const SILENCE_THRESHOLD = 1500; // 1.5 seconds of silence

  const {
    browserSupportsSpeechRecognition,
    transcript,
    listening,
    resetTranscript,
  } = useSpeechRecognition({
    commands: [
      {
        command: "*",
        callback: (command) => {
          const processedText = processWithContext(command);
          onTranscriptChange?.(processedText);
          setShowWave(true);
        },
      },
    ],
  });

  const stopRecording = useCallback(() => {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state === "recording"
    ) {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current.stream
        .getTracks()
        .forEach((track) => track.stop());
    }
    SpeechRecognition.stopListening();
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
    }
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }
    resetTranscript();
  }, [resetTranscript]);

  const startRecording = useCallback(async () => {
    try {
      setError(null);
      setIsProcessing(true);

      // Clean up any existing resources first
      stopRecording();

      // Request microphone access
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      // Setup audio context and analyzer
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      const audioContext = new AudioContextClass();
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.8;
      source.connect(analyser);

      // Store refs
      audioContextRef.current = audioContext;
      analyserRef.current = analyser;
      mediaRecorderRef.current = new MediaRecorder(stream);
      audioChunksRef.current = [];

      // Setup media recorder
      mediaRecorderRef.current.ondataavailable = (event) => {
        audioChunksRef.current.push(event.data);
      };

      mediaRecorderRef.current.onstop = () => {
        if (animationFrameRef.current) {
          cancelAnimationFrame(animationFrameRef.current);
          animationFrameRef.current = null;
        }
        if (
          audioContextRef.current &&
          audioContextRef.current.state !== "closed"
        ) {
          audioContextRef.current.close();
          audioContextRef.current = null;
        }
      };

      // Start recording and visualization
      mediaRecorderRef.current.start();
      SpeechRecognition.startListening({
        continuous: true,
        language: "en-US",
      });

      // Start visualization
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const drawWaveform = () => {
            if (!isRecording || !analyserRef.current) return;

            const bufferLength = analyserRef.current.frequencyBinCount;
            const dataArray = new Uint8Array(bufferLength);
            analyserRef.current.getByteTimeDomainData(dataArray);

            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.lineWidth = 2;
            ctx.strokeStyle = "rgba(100, 116, 139, 0.3)";
            ctx.beginPath();

            const sliceWidth = canvas.width / bufferLength;
            let x = 0;

            for (let i = 0; i < bufferLength; i++) {
              const v = dataArray[i] / 128.0;
              const y = (v * canvas.height) / 2;

              if (i === 0) {
                ctx.moveTo(x, y);
              } else {
                ctx.lineTo(x, y);
              }

              x += sliceWidth;
            }

            ctx.lineTo(canvas.width, canvas.height / 2);
            ctx.stroke();

            animationFrameRef.current = requestAnimationFrame(drawWaveform);
          };

          drawWaveform();
        }
      }

      setIsProcessing(false);
    } catch (error) {
      console.error("Error accessing microphone:", error);
      setError(
        "Failed to access microphone. Please check your permissions and try again.",
      );
      setIsProcessing(false);
      stopRecording();
    }
  }, [isRecording, stopRecording]);

  // Handle recording state changes
  useEffect(() => {
    if (isRecording) {
      startRecording();
      setShowWave(true);
    } else {
      stopRecording();
      setShowWave(false);
    }
    return () => {
      stopRecording();
      setShowWave(false);
    };
  }, [isRecording, startRecording, stopRecording]);

  // Handle transcript changes and auto-send
  useEffect(() => {
    if (transcript && listening) {
      const processedText = processWithContext(transcript);
      onTranscriptChange?.(processedText);

      // Reset silence timer when new speech is detected
      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
      }

      // Set new silence timer
      silenceTimerRef.current = setTimeout(() => {
        if (transcript.trim().length > 0) {
          setShowWave(false);
          onSilence?.();
          onAutoSend?.();
          stopRecording();
        }
      }, SILENCE_THRESHOLD);
    }
  }, [
    transcript,
    listening,
    onTranscriptChange,
    onAutoSend,
    onSilence,
    stopRecording,
  ]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopRecording();
    };
  }, [stopRecording]);

  // Process transcript with context awareness
  const processWithContext = (text: string): string => {
    let processedText = text.toLowerCase();

    // Check for company-specific terms first
    for (const term of contextDictionary.company) {
      if (processedText.includes(term)) {
        processedText = processedText.replace(
          new RegExp(term, "gi"),
          "AlgoForce",
        );
      }
    }

    // Check for command words
    for (const command of contextDictionary.commands) {
      if (processedText.includes(command)) {
        processedText = processedText.replace(
          new RegExp(command, "gi"),
          command,
        );
      }
    }

    // Check for subject words
    for (const subject of contextDictionary.subjects) {
      if (processedText.includes(subject)) {
        processedText = processedText.replace(
          new RegExp(subject, "gi"),
          subject,
        );
      }
    }

    // Check for modifier words
    for (const modifier of contextDictionary.modifiers) {
      if (processedText.includes(modifier)) {
        processedText = processedText.replace(
          new RegExp(modifier, "gi"),
          modifier,
        );
      }
    }

    return processedText;
  };

  if (!browserSupportsSpeechRecognition) {
    return (
      <div className="p-4 text-red-500">
        Your browser doesn&apos;t support speech recognition. Please try Chrome,
        Edge, or Safari.
      </div>
    );
  }

  if (error) {
    return <div className="p-4 text-red-500">{error}</div>;
  }

  return (
    <div className="relative w-full">
      {isProcessing && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/5">
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-slate-500 border-t-transparent"></div>
        </div>
      )}
      {showWave && (
        <canvas
          ref={canvasRef}
          className="h-8 w-full"
          width={800}
          height={32}
        />
      )}
    </div>
  );
}
