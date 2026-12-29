// app/api/watchdog/watchdog-errors/route.ts
export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { Prisma, WatchdogErrorStatus } from "@prisma/client";
import { z } from "zod";
import crypto from "crypto";

const MANILA_TZ = "Asia/Manila";

/* ──────────────────────────────────────────────────────────── */
/* Query-string validation                                      */
/* ──────────────────────────────────────────────────────────── */
const qSchema = z.object({
  take: z.coerce.number().min(1).max(100).default(10),
  skip: z.coerce.number().min(0).default(0),
  q: z.string().optional(),
  severities: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(",") : [])),
  categories: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(",") : [])),
  status: z.enum(["Active", "Resolved", "All"]).optional().default("All"),
  sort: z
    .enum(["startedAt", "lastSeenAt", "resolvedAt"])
    .optional()
    .default("lastSeenAt"),
  dir: z.enum(["asc", "desc"]).optional().default("desc"),
});

/* ──────────────────────────────────────────────────────────── */
/* GET /api/watchdog/watchdog-errors                            */
/* ──────────────────────────────────────────────────────────── */
export async function GET(req: NextRequest) {
  // Parse
  const parsed = qSchema.safeParse(
    Object.fromEntries(req.nextUrl.searchParams),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const { take, skip, q, severities, categories, status, sort, dir } =
    parsed.data;

  // Where
  const where: Prisma.WatchdogErrorWhereInput = {};
  if (status !== "All") where.status = status as WatchdogErrorStatus;

  if (Array.isArray(severities) && severities.length) {
    where.severity = { in: severities };
  }
  if (Array.isArray(categories) && categories.length) {
    where.category = { in: categories };
  }

  if (q?.trim()) {
    const term = q.trim();
    const isHex24 = /^[0-9a-fA-F]{24}$/.test(term);
    where.OR = [
      ...(isHex24 ? [{ id: term }] : []),
      { typeKey: { contains: term.toLowerCase() } },
      { accountKey: { contains: term.toLowerCase() } },
      { type: { contains: term, mode: "insensitive" } },
      { account: { contains: term, mode: "insensitive" } },
    ];
  }

  // OrderBy (only allow the 3 sortable date fields)
  const orderBy: Prisma.WatchdogErrorOrderByWithRelationInput = {
    [sort]: dir,
  };

  // Query
  const [rows, total] = await Promise.all([
    prisma.watchdogError.findMany({
      where,
      orderBy,
      take,
      skip,
    }),
    prisma.watchdogError.count({ where }),
  ]);

  return NextResponse.json({ rows, total });
}
/* ---------------- 4-hour checkpoints + 10m grace helpers --------------- */

function getLocalHM(
  d: Date,
  timeZone: string,
): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return { hour: h, minute: m };
}

function minutesSinceLastCheckpoint(d: Date, timeZone: string): number {
  const { hour, minute } = getLocalHM(d, timeZone);
  const lastBlockHour = Math.floor(hour / 4) * 4; // 0,4,8,12,16,20
  return (hour - lastBlockHour) * 60 + minute; // 0..239
}

function inGraceAfterCheckpoint(
  d: Date,
  timeZone: string,
  graceMins = 10,
): boolean {
  return minutesSinceLastCheckpoint(d, timeZone) < graceMins;
}

async function shouldOpenEpisodeNow(args: {
  now: Date;
  timeZone: string;
  typeKey: string;
  accountKey: string;
}): Promise<boolean> {
  if (!inGraceAfterCheckpoint(args.now, args.timeZone, 10)) return true;

  // Inside grace: only open if it has already persisted >10 minutes.
  const tenMinsAgo = new Date(args.now.getTime() - 10 * 60 * 1000);
  const earliest = await prisma.errorLog.findFirst({
    where: {
      type: { equals: args.typeKey, mode: "insensitive" },
      accounts: { has: args.accountKey },
      ts: { gte: tenMinsAgo },
    },
    orderBy: { ts: "asc" },
    select: { ts: true },
  });
  if (!earliest) return false;
  return earliest.ts.getTime() <= tenMinsAgo.getTime();
}

/* -------------------------- POST (ingest) -------------------------- */

const inboundErrorSchema = z.object({
  type: z.string().min(1),
  accounts: z.array(z.string().trim()).optional().default([]),
  severity: z
    .enum(["info", "warn", "error", "crit"])
    .optional()
    .default("error"),
  role: z
    .enum(["system", "watchdog", "assistant"])
    .optional()
    .default("watchdog"),
});

const snapshotSchema = z.object({
  ts: z.coerce.number().int().positive(),
  errors: z.array(inboundErrorSchema),
});

type InboundError = z.infer<typeof inboundErrorSchema>;

function normKey(s: string): string {
  return s.trim().toLowerCase();
}

function sigForLog(e: InboundError, account: string, ts: Date): string {
  const payload = `${ts.getTime()}|${normKey(e.type)}|${normKey(account)}|${e.severity}|${e.role}`;
  return crypto.createHash("sha1").update(payload).digest("hex");
}

function toCategory(e: InboundError): string {
  const t = normKey(e.type);
  if (t.includes("mismatch")) return "mismatch";
  if (t.includes("aws") || t.includes("s3") || t.includes("ec2")) return "aws";
  return "other";
}

export async function POST(req: Request) {
  const parsed = snapshotSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const now = new Date(Number(parsed.data.ts));
  const inbound = parsed.data.errors;

  type Key = { typeKey: string; accountKey: string };
  const currentKeys = new Set<string>();
  const currentList: Key[] = [];

  // 1) Append immutable ErrorLogs (idempotent via sig) – Mongo-safe upsert
  const logs: Prisma.ErrorLogCreateInput[] = [];
  for (const e of inbound) {
    const accounts = (e.accounts?.length ? e.accounts : [""]).map(normKey);
    for (const acct of accounts) {
      const sig = sigForLog(e, acct, now);
      logs.push({
        type: normKey(e.type),
        accounts: [acct],
        severity: e.severity,
        category: toCategory(e),
        ts: now,
        sig,
        meta: {},
        createdAt: now,
      });
      const k = `${normKey(e.type)}|${acct}`;
      if (!currentKeys.has(k)) {
        currentKeys.add(k);
        currentList.push({ typeKey: normKey(e.type), accountKey: acct });
      }
    }
  }

  if (logs.length) {
    await Promise.all(
      logs.map((data) =>
        prisma.errorLog.upsert({
          where: { sig: data.sig },
          update: {}, // immutable log: do nothing if exists
          create: data,
        }),
      ),
    );
  }

  // 2) Resolve episodes not present anymore
  const active = await prisma.watchdogError.findMany({
    where: { status: "Active" },
    select: { id: true, typeKey: true, accountKey: true },
  });

  const incomingSet = new Set(
    currentList.map((k) => `${k.typeKey}|${k.accountKey}`),
  );
  const toResolve = active.filter(
    (r) => !incomingSet.has(`${r.typeKey}|${r.accountKey}`),
  );

  if (toResolve.length) {
    const ops = toResolve.map((r) =>
      prisma.watchdogError.update({
        where: { id: r.id },
        data: { status: "Resolved", resolvedAt: now, lastSeenAt: now },
      }),
    );
    await prisma.$transaction(ops);
  }

  // 3) Upsert for incoming set: update existing active or consider opening new
  for (const { typeKey, accountKey } of currentList) {
    const existing = await prisma.watchdogError.findFirst({
      where: { typeKey, accountKey, status: "Active" },
    });

    if (existing) {
      await prisma.watchdogError.update({
        where: { id: existing.id },
        data: {
          lastSeenAt: now,
          occurrences: { increment: 1 },
        },
      });
      continue;
    }

    const okToOpen = await shouldOpenEpisodeNow({
      now,
      timeZone: MANILA_TZ,
      typeKey,
      accountKey,
    });
    if (!okToOpen) continue;

    await prisma.watchdogError.create({
      data: {
        type: typeKey,
        typeKey,
        account: accountKey || "",
        accountKey,
        category: "other",
        severity: "error",
        status: "Active",
        startedAt: now,
        lastSeenAt: now,
        occurrences: 1,
      },
    });
  }

  return NextResponse.json({ ok: true });
}
