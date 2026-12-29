// app/api/watchdog/system-feed/route.ts
export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/db/prisma";
import { sha1Hex } from "@/lib/time";

/* ---------------- types ---------------- */
type Role = "watchdog" | "system";
type Level = "info" | "warn" | "error" | "crit" | string;

type LineDTO = {
  level: Level;
  text: string;
  ts: number; // ms epoch
  role?: Role;
};

type PersistBody = {
  lines: LineDTO[];
};

/* -------------- helpers -------------- */
function norm(s: string): string {
  return s.trim().toLowerCase();
}

function parseResolved(
  text: string,
): { type: string; account: string | null } | null {
  if (!text.startsWith("Resolved:")) return null;
  const rest = text.slice("Resolved:".length).trim();
  const parts = rest.split(" — ");
  const t = (parts[0] ?? "").trim();
  const a = (parts[1] ?? "").trim();
  if (!t) return null;
  return { type: t, account: a || null };
}

function dayKeyFor(d: Date): string {
  // YYYY-MM-DD (UTC)
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/* ---------------- POST ---------------- */
export async function POST(req: Request) {
  const body = (await req.json()) as PersistBody;
  const lines = Array.isArray(body?.lines) ? body.lines : [];
  if (!lines.length) return NextResponse.json({ ok: true, saved: 0 });

  let saved = 0;

  for (const ln of lines) {
    const tsMs = Number(ln.ts) || Date.now();
    const tsDate = new Date(tsMs);
    const role: Role = ln.role === "system" ? "system" : "watchdog";
    const level = String(ln.level || "info");
    const text = String(ln.text || "");
    const sig = sha1Hex(`${tsMs}|${level}|${role}|${text}`);

    // 1) persist SystemFeedEvent (idempotent on sig)
    try {
      await prisma.systemFeedEvent.upsert({
        where: { sig },
        create: {
          level,
          text,
          role,
          ts: tsDate,
          dayKey: dayKeyFor(tsDate),
          sig,
          createdAt: new Date(),
        },
        update: {},
      });
      saved += 1;
    } catch {
      /* ignore duplicates */
    }

    // 2) lifecycle resolution: "Resolved: TYPE — account?" → update WatchdogError
    const res = parseResolved(text);
    if (res) {
      const typeKey = norm(res.type);
      if (res.account && res.account.trim()) {
        const accountKey = norm(res.account);
        // Resolve one active episode
        await prisma.watchdogError.updateMany({
          where: { typeKey, accountKey, status: "Active" },
          data: { status: "Resolved", resolvedAt: tsDate, lastSeenAt: tsDate },
        });
      } else {
        // Resolve all active episodes matching the type (any account)
        await prisma.watchdogError.updateMany({
          where: { typeKey, status: "Active" },
          data: { status: "Resolved", resolvedAt: tsDate, lastSeenAt: tsDate },
        });
      }
    }
  }

  return NextResponse.json({ ok: true, saved });
}

/* ---------------- GET (history paging) ---------------- */
// GET /api/watchdog/system-feed?limit=200&before=1700000000000
const qSchema = z.object({
  limit: z.coerce.number().min(1).max(500).default(200),
  before: z
    .string()
    .optional()
    .transform((s) =>
      s && Number.isFinite(Number(s)) ? new Date(Number(s)) : undefined,
    ),
});

export async function GET(req: NextRequest) {
  const parsed = qSchema.safeParse(
    Object.fromEntries(req.nextUrl.searchParams),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const { limit, before } = parsed.data;

  const where = before ? { ts: { lt: before } } : {};
  const rows = await prisma.systemFeedEvent.findMany({
    where,
    orderBy: { ts: "desc" }, // newest first, we’ll reverse
    take: limit,
  });

  const reversed = rows.slice().reverse();
  const nextBefore = reversed.length ? reversed[0]!.ts.getTime() : null;

  const lines = reversed.map((r) => ({
    level: r.level,
    text: r.text,
    ts: r.ts.getTime(),
    role: r.role === "system" ? "system" : "watchdog",
  }));

  return NextResponse.json({
    ok: true,
    lines,
    page: { hasMore: rows.length === limit, nextBefore },
  });
}
