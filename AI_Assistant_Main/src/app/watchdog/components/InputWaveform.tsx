// app/watchdog/components/InputWaveform.tsx
// This component renders a live waveform visualizer for audio input using the Web Audio API
"use client";
import * as React from "react";

export function InputWaveform({
  analyser,
  isActive,
  height = 36,          // logical CSS px; auto-scales for DPR
  minWidth = 140,
}: {
  analyser: AnalyserNode | null;
  isActive: boolean;
  height?: number;
  minWidth?: number;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);

  // Resize canvas to parent’s width and devicePixelRatio for sharp lines
  React.useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;

    const ro = new ResizeObserver(() => {
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const cssW = cv.parentElement ? cv.parentElement.clientWidth : cv.clientWidth || 300;
      const cssH = height;
      cv.width = Math.max(1, Math.floor(cssW * dpr));
      cv.height = Math.max(1, Math.floor(cssH * dpr));
      cv.style.width = `${cssW}px`;
      cv.style.height = `${cssH}px`;
      const ctx = cv.getContext("2d");
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    });

    ro.observe(cv.parentElement ?? cv);
    return () => ro.disconnect();
  }, [height]);

  React.useEffect(() => {
    if (!analyser || !isActive) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const buffer = new Uint8Array(analyser.fftSize);
    let raf = 0;
    const draw = () => {
      analyser.getByteTimeDomainData(buffer);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.lineWidth = 2;
      const rootStyles = window.getComputedStyle(document.documentElement);
      ctx.strokeStyle = rootStyles.getPropertyValue("--color-muted-foreground").trim() || "#888";
      ctx.beginPath();
      const slice = canvas.width / buffer.length;
      for (let i = 0; i < buffer.length; i++) {
        const v = buffer[i] / 128.0;
        const y = (v * canvas.height) / 2;
        if (i === 0) ctx.moveTo(0, y);
        else ctx.lineTo(i * slice, y);
      }
      ctx.stroke();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [analyser, isActive]);

  return (
    <canvas
      ref={canvasRef}
      className="bg-muted rounded transition-opacity duration-200"
      style={{ opacity: isActive ? 1 : 0.4, minWidth, minHeight: 32, width: "100%" }}
      aria-label="Live waveform"
    />
  );
}
