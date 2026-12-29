import crypto from "node:crypto";

export function sha1Hex(input: string): string {
  return crypto.createHash("sha1").update(input).digest("hex");
}

export function manilaDayKey(d: Date): string {
  // en-CA yields YYYY-MM-DD
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(d);
}

export function fromMs(ms: number): Date {
  return new Date(ms);
}
