import { existsSync, readFileSync } from "fs";
import { join, isAbsolute } from "path";

/* ------------------------------------------------------------------ */
/*  Locate balance.json                                               */
/* ------------------------------------------------------------------ */

const fallbackPath = join(
  "C:",
  "Users",
  "Algoforce",
  "Documents",
  "GitHub",
  "Algoforce",
  "AFMonitor",
  "dashboard",
  "balance.json",
);

const envPath = process.env.BALANCE_FILE;

/** Absolute path to the JSON file we’ll read. */
const balanceFile = envPath
  ? isAbsolute(envPath)
    ? envPath
    : join(process.cwd(), envPath)
  : fallbackPath;

/* ------------------------------------------------------------------ */
/*  Cached map                                                        */
/* ------------------------------------------------------------------ */

let map: Record<string, number> | null = null;

/**
 * Look up a single account’s USD balance from the local JSON file.
 * Returns `null` if the key is missing **or** the file can’t be read.
 */
export function baselineUsd(accountKey: string): number | null {
  if (!map) {
    if (!existsSync(balanceFile)) return null;

    try {
      map = JSON.parse(readFileSync(balanceFile, "utf8"));
    } catch (err) {
      console.warn(`[baselineUsd] malformed JSON in ${balanceFile}:`, err);
      map = {};
    }
  }

  /* ✅  safe even if map is still null for some reason */
  return map?.[accountKey] ?? null;
}
