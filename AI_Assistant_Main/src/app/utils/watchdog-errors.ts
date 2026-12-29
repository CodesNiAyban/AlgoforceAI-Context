// app/utils/errors.ts
export type ErrorInfo = { type?: string; accounts?: string[] };

export type Severity = "crit" | "warn" | "info";

export type Badge = {
  icon: "online" | "redis" | "mode";
  label: string;        // e.g., "REDIS: SSH OK" or "REDIS: TIMEOUT"
  ok: boolean;
};

export function deriveSeverityFromErrors(errors: ErrorInfo[]): Severity | undefined {
  if (!errors || errors.length === 0) return undefined;
  const hasCrit = errors.some((e) => {
    const t = (e.type || "").toLowerCase();
    return t.includes("crit") || t.includes("l3") || t.includes("critical") || t.includes("fatal");
  });
  return hasCrit ? "crit" : "warn";
}

export function deriveSummary(errors: ErrorInfo[]): { badges: Badge[]; stamp: number } {
  let onlineOk = true;
  let redisOk = true;
  let redisReason = "SSH OK";
  let mode: "RW" | "RO" = "RW";

  for (const e of errors) {
    const t = (e.type || "").toLowerCase();

    // ONLINE
    if (t.includes("internet") || t.includes("offline") || t.includes("online:fail")) {
      onlineOk = false;
    }

    // REDIS / TUNNEL (make reason explicit)
    if (t.includes("redis") || t.includes("tunnel") || t.includes("ssh")) {
      if (
        t.includes("auth") ||
        t.includes("noauth") ||
        t.includes("invalid password")
      ) {
        redisReason = "AUTH FAIL";
      } else if (t.includes("timeout")) {
        redisReason = "TIMEOUT";
      } else if (t.includes("tcp")) {
        redisReason = "TCP FAIL";
      } else if (t.includes("ssh") || t.includes("tunnel")) {
        redisReason = "SSH DOWN";
      } else if (t.includes("conn") || t.includes("refused")) {
        redisReason = "CONN DOWN";
      } else {
        redisReason = "ERROR";
      }
      redisOk = false;
    }

    // MODE
    if (t.includes("readonly") || t.includes("redis:ro") || t.includes("ro-mode")) {
      mode = "RO";
    }
  }

  const badges: Badge[] = [
    { icon: "online", label: "ONLINE " + (onlineOk ? "OK" : "OFFLINE"), ok: onlineOk },
    { icon: "redis",  label: redisOk ? "REDIS: SSH OK" : `REDIS: ${redisReason}`, ok: redisOk },
    { icon: "mode",   label: `MODE: ${mode}`, ok: mode === "RW" },
  ];

  return { badges, stamp: Date.now() };
}
