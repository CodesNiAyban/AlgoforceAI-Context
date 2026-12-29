"use client";

import { useServiceStatus } from "@/app/watchdog/components/useServiceStatus";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

type MicState = "granted" | "denied" | "prompt" | "unknown";

export function ServiceStatusChecker() {
  const { status, loading } = useServiceStatus();

  const [dismissedBinance, setDismissedBinance] = useState(false);
  const [dismissedRedis, setDismissedRedis] = useState(false);
  const [dismissedMic, setDismissedMic] = useState(false);
  const [awaitingUnlockToast, setAwaitingUnlockToast] = useState(false);
  const [entering, setEntering] = useState(true);
  const [micPermission, setMicPermission] = useState<MicState>("unknown");

  // Enter animation
  useEffect(() => {
    const t = setTimeout(() => setEntering(false), 10);
    return () => clearTimeout(t);
  }, []);

  // Microphone permission tracking
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.permissions?.query) {
      setMicPermission("unknown");
      return;
    }
    let cancelled = false;
    navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((statusObj) => {
        if (cancelled) return;
        setMicPermission(statusObj.state as MicState);
        statusObj.onchange = () =>
          setMicPermission(statusObj.state as MicState);
      })
      .catch(() => setMicPermission("unknown"));
    return () => {
      cancelled = true;
    };
  }, []);

  // “Homer unlocked” one-shot toast after first user gesture
  useEffect(() => {
    const onUnlocked = () => {
      if (!awaitingUnlockToast) return;
      toast.info('Homer is now active. Say "Hey Homer" to wake me up.');
      setAwaitingUnlockToast(false);
    };
    window.addEventListener("service-status-assistant-unlocked", onUnlocked);
    return () =>
      window.removeEventListener(
        "service-status-assistant-unlocked",
        onUnlocked,
      );
  }, [awaitingUnlockToast]);

  // --- Derive current service states from SSE snapshot ---
  const isBinanceOffline = Boolean(status && !status.internetOk);
  const isRedisOffline = Boolean(status && !status.redisTcpOk);
  const isRedisReadonly =
    status?.redisReadonly ||
    (status?.mode ?? "Unavailable") === "Read-Only" ||
    (status?.reasons ?? []).includes("redis_readonly");

  const hadConnReset = (status?.reasons ?? []).includes("redis_conn_reset");

  // Which alerts should be visible right now?
  const micAlertVisible =
    !dismissedMic && (micPermission === "prompt" || micPermission === "denied");
  const binanceAlertVisible = !dismissedBinance && isBinanceOffline;
  const redisAlertVisible =
    !dismissedRedis && (isRedisOffline || isRedisReadonly);

  const anyAlertVisible =
    micAlertVisible || binanceAlertVisible || redisAlertVisible;

  // Don’t render until we’ve got an SSE snapshot (or nothing to show)
  if (loading || !anyAlertVisible) return null;

  return (
    <div className="fixed top-4 left-1/2 z-50 -translate-x-1/2 transform">
      <Card
        className={`w-full max-w-sm space-y-4 p-4 shadow-lg transition-all duration-300 ease-in-out ${
          entering ? "-translate-y-4 opacity-0" : "translate-y-0 opacity-100"
        }`}
      >
        {/* 🎤 Microphone alert */}
        {micAlertVisible && (
          <Alert variant="warning" className="flex flex-col space-y-2">
            <div className="flex items-start space-x-2">
              <AlertTriangle className="h-5 w-5 flex-shrink-0" />
              <div>
                <AlertTitle>Microphone Access Required</AlertTitle>
                <AlertDescription>
                  Homer cannot be activated until you allow microphone access.
                </AlertDescription>
              </div>
            </div>
            <Button
              size="sm"
              onClick={() => setDismissedMic(true)}
              className="w-full cursor-pointer hover:opacity-80"
            >
              Dismiss
            </Button>
          </Alert>
        )}

        {/* 🔴 Binance offline */}
        {binanceAlertVisible && (
          <Alert variant="destructive" className="flex flex-col space-y-2">
            <div className="flex items-start space-x-2">
              <AlertTriangle className="h-5 w-5 flex-shrink-0" />
              <div>
                <AlertTitle>Binance Unreachable</AlertTitle>
                <AlertDescription>
                  We couldn’t reach the Binance API. Binance features may be
                  unavailable.
                </AlertDescription>
              </div>
            </div>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => setDismissedBinance(true)}
              className="w-full cursor-pointer hover:opacity-80"
            >
              Dismiss
            </Button>
          </Alert>
        )}

        {/* 🔴 Redis offline / read-only */}
        {redisAlertVisible && (
          <Alert variant="destructive" className="flex flex-col space-y-2">
            <div className="flex items-start space-x-2">
              <AlertTriangle className="h-5 w-5 flex-shrink-0" />
              <div>
                <AlertTitle>
                  {isRedisOffline ? "Redis Offline" : "Redis Read-Only"}
                </AlertTitle>
                <AlertDescription>
                  {isRedisOffline
                    ? "The Redis service is currently offline. Manual trades and dashboard features may not work."
                    : "Redis is in read-only mode. Manual trades may not work."}
                </AlertDescription>
              </div>
            </div>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => setDismissedRedis(true)}
              className="w-full cursor-pointer hover:opacity-80"
            >
              Dismiss
            </Button>
          </Alert>
        )}

        {/* 🟠 Optional: surface flapping connections without marking offline */}
        {hadConnReset && !isRedisOffline && !isRedisReadonly && (
          <Alert variant="warning" className="flex flex-col space-y-2">
            <div className="flex items-start space-x-2">
              <AlertTriangle className="h-5 w-5 flex-shrink-0" />
              <div>
                <AlertTitle>Redis Connection Flaps Detected</AlertTitle>
                <AlertDescription>
                  We observed recent socket resets to Redis. Live updates may be
                  intermittent. If this persists, inspect your tunnel/NAT/ALB
                  idle timeouts.
                </AlertDescription>
              </div>
            </div>
          </Alert>
        )}
      </Card>
    </div>
  );
}
