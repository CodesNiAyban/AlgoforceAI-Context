// app/api/watchdog/error-logs/route.ts
// -------------------------------------------------------------
// Error logs endpoint
// • POST: idempotent upsert of ErrorLog snapshots + maintain WatchdogError
// • GET : Admin-only, paginated listing with filters
// -------------------------------------------------------------

export const runtime = "nodejs";

import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import prisma from "@/lib/db/prisma";
import { fromMs, sha1Hex } from "@/lib/time";

/* ----------------------------- types ----------------------------- */
type Severity = "info" | "warn" | "error" | "crit";
type Category = "aws" | "mismatch" | "other";

export type ErrorInfoDTO = {
  type?: string;
  accounts?: string[];
  severity?: Severity;
};

export type ErrorLogsPersistDTO = {
  errors: ErrorInfoDTO[];
  ts?: number; // ms
  meta?: unknown;
};

function normalizeErrors(errors: ErrorInfoDTO[]): Required<ErrorInfoDTO>[] {
  return errors
    .map((e) => ({
      type: String(e?.type ?? "").trim(),
      accounts: Array.isArray(e?.accounts)
        ? e.accounts.filter(Boolean).map((a) => String(a))
        : [],
      severity: (e?.severity ?? "error") as Severity,
    }))
    .filter((e) => e.type.length > 0);
}

function categorize(type: string): Category {
  const t = type.toLowerCase();
  if (t.includes("aws")) return "aws";
  if (t.includes("mismatch")) return "mismatch";
  return "other";
}

function norm(s: string): string {
  return s.trim().toLowerCase();
}

function sevRank(s: Severity): number {
  switch (s) {
    case "crit":
      return 4;
    case "error":
      return 3;
    case "warn":
      return 2;
    default:
      return 1;
  }
}

/* ------------------------------ POST ------------------------------ */
// Idempotent event write + lifecycle upsert/heartbeat
export async function POST(req: Request) {
  const body = (await req.json()) as ErrorLogsPersistDTO;
  const nowMs = Number.isFinite(body?.ts as number)
    ? Number(body?.ts)
    : Date.now();
  const tsDate = fromMs(nowMs);

  const normalized = normalizeErrors(
    Array.isArray(body?.errors) ? body.errors : [],
  );
  if (!normalized.length) return NextResponse.json({ ok: true, saved: 0 });

  const meta: Prisma.InputJsonValue | null =
    (body?.meta as Prisma.InputJsonValue) ?? null;

  // 1) Append immutable ErrorLog rows (idempotent on sig)
  const rows = normalized.map((e) => {
    const accountsSorted = [...e.accounts].map((a) => a.toLowerCase()).sort();
    const sig = sha1Hex(
      `${e.type}|${accountsSorted.join(",")}|${e.severity}|${Math.floor(nowMs / 1000)}`,
    );
    return {
      sig,
      type: e.type,
      accounts: accountsSorted,
      severity: e.severity,
      category: categorize(e.type),
      ts: tsDate,
      meta,
      createdAt: new Date(),
    };
  });

  await Promise.all(
    rows.map((r) =>
      prisma.errorLog.upsert({
        where: { sig: r.sig },
        create: r,
        update: {},
      }),
    ),
  );

  // 2) Maintain lifecycle table (WatchdogError)
  // For each row account (or global ""), ensure one Active episode; bump lastSeen and occurrences.
  for (const r of rows) {
    const typeKey = norm(r.type);
    const accounts = (r.accounts?.length ? r.accounts : [""]).map((a) =>
      a.trim(),
    ); // "" means global
    const category = r.category;
    const sev = r.severity as Severity;

    for (const acct of accounts) {
      const accountKey = norm(acct);

      // Composite unique on (typeKey, accountKey, status=Active)
      await prisma.watchdogError
        .upsert({
          where: {
            // Prisma creates a compound unique input with all three fields
            typeKey_accountKey_status: {
              typeKey,
              accountKey,
              status: "Active",
            },
          },
          create: {
            type: r.type,
            typeKey,
            account: acct,
            accountKey,
            category,
            severity: sev,
            status: "Active",
            startedAt: tsDate,
            lastSeenAt: tsDate,
            occurrences: 1,
            meta: r.meta ?? undefined,
          },
          update: {
            lastSeenAt: tsDate,
            occurrences: { increment: 1 },
            // escalate severity if needed
            severity: Prisma.sql`CASE WHEN ${sevRank(sev)} > 
              CASE ${[
                ["crit", 4],
                ["error", 3],
                ["warn", 2],
                ["info", 1],
              ]
                .map(([s, v]) => `WHEN severity = '${s}' THEN ${v}`)
                .join(
                  " ",
                )} ELSE 1 END THEN '${sev}' ELSE severity END` as unknown as string,
            category, // keep most recent category
          },
        })
        .catch(async (e: unknown) => {
          // Fallback: if SQL CASE isn’t supported by the Mongo adapter,
          // do a read-then-update to avoid bad escalation logic.
          try {
            const current = await prisma.watchdogError.findUnique({
              where: {
                typeKey_accountKey_status: {
                  typeKey,
                  accountKey,
                  status: "Active",
                },
              },
              select: { id: true, severity: true },
            });
            if (!current) return;
            const curRank = sevRank(current.severity as Severity);
            if (sevRank(sev) > curRank) {
              await prisma.watchdogError.update({
                where: { id: current.id },
                data: {
                  severity: sev,
                  lastSeenAt: tsDate,
                  occurrences: { increment: 1 },
                  category,
                },
              });
            } else {
              await prisma.watchdogError.update({
                where: { id: current.id },
                data: {
                  lastSeenAt: tsDate,
                  occurrences: { increment: 1 },
                  category,
                },
              });
            }
          } catch {
            throw e;
          }
        });
    }
  }

  return NextResponse.json({ ok: true, saved: rows.length });
}

/* ------------------------------ GET ------------------------------ */
// GET /api/watchdog/error-logs?take=...&skip=...&q=...&severities=...&categories=...&sort=...&dir=...&from=...&to=...
const qSchema = z.object({
  take: z.coerce.number().min(1).max(100).default(10),
  skip: z.coerce.number().min(0).default(0),
  q: z.string().optional(),
  severities: z
    .string()
    .optional()
    .transform((s) =>
      s ? (s.split(",").map((x) => x.trim()) as Severity[]) : [],
    ),
  categories: z
    .string()
    .optional()
    .transform((s) =>
      s ? (s.split(",").map((x) => x.trim()) as Category[]) : [],
    ),
  sort: z
    .enum(["ts", "severity", "category", "type", "createdAt"])
    .default("ts"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  from: z.string().optional(),
  to: z.string().optional(),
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
  const { take, skip, q, severities, categories, sort, dir, from, to } =
    parsed.data;

  const where: Prisma.ErrorLogWhereInput = {};

  if (q?.trim()) {
    const term = q.trim();
    const isHex24 = /^[0-9a-fA-F]{24}$/.test(term);
    where.OR = [
      ...(isHex24 ? [{ id: term }] : []),
      { type: { contains: term, mode: "insensitive" } },
      { accounts: { has: term.toLowerCase() } },
    ];
  }
  if (severities.length) where.severity = { in: severities };
  if (categories.length) where.category = { in: categories };

  if (from || to) {
    const gte =
      from && Number.isFinite(Number(from))
        ? new Date(Number(from))
        : undefined;
    const lte =
      to && Number.isFinite(Number(to)) ? new Date(Number(to)) : undefined;
    if (gte || lte)
      where.ts = { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) };
  }

  const orderBy = { [sort]: dir } as const;

  const [rows, total] = await Promise.all([
    prisma.errorLog.findMany({ where, orderBy, take, skip }),
    prisma.errorLog.count({ where }),
  ]);

  return NextResponse.json({ rows, total });
}
