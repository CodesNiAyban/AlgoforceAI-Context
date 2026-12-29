export function buildPosSummary(
  qty0: number,
  sym0: string,
  qty1: number,
  sym1: string,
  usd: number,
  lev: number,
): string {
  const usdFmt = usd.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `(${qty0} ${sym0}) ${qty1 ? `(${qty1}` : ""} ${sym1 ? `${sym1})` : ""}($${usdFmt}) (${lev}x)`;
}

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

/**
 * Write a log line to console with a human‑readable timestamp
 * in Philippine local time (Asia/Manila), without the zone abbreviation,
 * plus level tag, and optionally push it.
 */
export function logWithLevel(
  msg: string,
  level: LogLevel = "INFO",
  push?: (line: string) => void,
): void {
  // Human‑friendly timestamp in Manila time, no zone name
  const time = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Manila",
  }).format(new Date());

  const line = `[${level}] (${time}) ${msg}`;

  switch (level) {
    case "ERROR":
      console.error(line);
      break;
    case "WARN":
      console.warn(line);
      break;
    case "DEBUG":
      console.debug(line);
      break;
    default:
      console.log(line);
  }

  if (push) {
    push(line + "\n\n");
  }
}
