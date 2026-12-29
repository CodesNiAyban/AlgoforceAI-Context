// app/api/watchdog/watchdog-errors/export/route.ts
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import prisma from "@/lib/db/prisma";
import { Prisma } from "@prisma/client";

const qSchema = z.object({
  status: z.enum(["Active", "Resolved", "All"]).optional().default("All"),
  sort: z
    .enum(["startedAt", "lastSeenAt", "resolvedAt"])
    .optional()
    .default("lastSeenAt"),
  dir: z.enum(["asc", "desc"]).optional().default("desc"),
  q: z.string().optional(),
  severities: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(",").map((x) => x.trim()) : [])),
  categories: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(",").map((x) => x.trim()) : [])),
  limit: z.coerce.number().min(1).max(200000).optional().default(50000),
});

function toCsvValue(val: unknown): string {
  if (val == null) return "";
  const s =
    val instanceof Date
      ? val.toISOString()
      : typeof val === "string"
        ? val
        : String(val);
  const needQuote = /[",\n]/.test(s);
  return needQuote ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(req: Request) {
  const { userId, sessionClaims } = await auth();
  if (!userId)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const role = String(sessionClaims?.role ?? "")
    .toLowerCase()
    .trim();
  if (role !== "admin")
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const parsed = qSchema.safeParse(
    Object.fromEntries(new URL(req.url).searchParams),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { status, sort, dir, q, severities, categories, limit } = parsed.data;

  const where: Prisma.WatchdogErrorWhereInput = {};
  if (status && status !== "All")
    where.status = status as Prisma.EnumWatchdogErrorStatusFilter;
  if (Array.isArray(severities) && severities.length)
    where.severity = { in: severities };
  if (Array.isArray(categories) && categories.length)
    where.category = { in: categories };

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

  const rows = await prisma.watchdogError.findMany({
    where,
    orderBy: { [sort]: dir },
    take: limit,
  });

  const headers = [
    "status",
    "severity",
    "category",
    "type",
    "account",
    "occurrences",
    "startedAt",
    "lastSeenAt",
    "resolvedAt",
    "id",
  ];
  const lines: string[] = [headers.join(",")];

  for (const r of rows) {
    lines.push(
      [
        r.status,
        r.severity,
        r.category,
        r.type,
        r.account ?? "global",
        r.occurrences,
        r.startedAt?.toISOString?.() ?? "",
        r.lastSeenAt?.toISOString?.() ?? "",
        r.resolvedAt?.toISOString?.() ?? "",
        r.id,
      ]
        .map(toCsvValue)
        .join(","),
    );
  }

  const csv = lines.join("\n");
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="watchdog-errors_export.csv"`,
    },
  });
}
