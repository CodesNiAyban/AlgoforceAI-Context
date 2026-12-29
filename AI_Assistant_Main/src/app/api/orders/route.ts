// app/api/orders/route.ts
// -------------------------------------------------------------
// Read-only endpoint – GET only
// • Returns paginated & filtered TradingOrder rows
// • Admins:
//     - no ?userId => ALL orders
//     - ?userId=X  => only X's orders
// • Non-admins: only their own orders
// -------------------------------------------------------------

import { auth } from "@clerk/nextjs/server";
import { Platform, Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { safeCount, safeFindMany } from "@/lib/db/prisma-retry";

/* ──────────────────────────────────────────────────────────── */
/* 1) Query-string validation (impersonation param handled separately) */
/* ──────────────────────────────────────────────────────────── */
const qSchema = z.object({
  take: z.coerce.number().min(1).max(100).default(10),
  skip: z.coerce.number().min(0).default(0),
  q: z.string().optional(),
  platforms: z
    .string()
    .optional()
    .transform((s) => (s ? (s.split(",") as Platform[]) : [])),
  sort: z
    .enum(
      Object.keys(Prisma.TradingOrderScalarFieldEnum) as [string, ...string[]],
    )
    .default("createdAt"),
  dir: z.enum(["asc", "desc"]).default("desc"),
});

/* ──────────────────────────────────────────────────────────── */
/* 2) GET /api/orders                                           */
/* ──────────────────────────────────────────────────────────── */
export async function GET(req: NextRequest) {
  // --- Auth ---
  const { userId: currentUserId, sessionClaims } = await auth();
  if (!currentUserId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const role = String(sessionClaims?.role ?? "")
    .toLowerCase()
    .trim();
  const isAdmin = role === "admin";

  // --- Parse filters (excluding userId) ---
  const parsed = qSchema.safeParse(
    Object.fromEntries(req.nextUrl.searchParams),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const { take, skip, q, platforms, sort, dir } = parsed.data;

  // --- Impersonation param ---
  const requestedUserIdRaw = req.nextUrl.searchParams.get("userId");
  const requestedUserId =
    requestedUserIdRaw && requestedUserIdRaw.trim()
      ? requestedUserIdRaw.trim()
      : null;

  // --- WHERE ---
  const where: Prisma.TradingOrderWhereInput = {};

  // Visibility:
  // - Non-admins → always their own orders
  // - Admins:
  //    - if userId provided → scope to that user
  //    - else → no userId filter (ALL)
  if (!isAdmin) {
    where.userId = currentUserId;
  } else if (requestedUserId) {
    where.userId = requestedUserId;
  }
  // NOTE: If your schema uses a different owner field, change `where.userId` accordingly.

  // Full-text search
  if (q?.trim()) {
    const term = q.trim();
    const isHex24 = /^[0-9a-fA-F]{24}$/.test(term);
    where.OR = [
      ...(isHex24 ? [{ id: term }] : []),
      { pairName: { contains: term, mode: "insensitive" } },
      { userName: { contains: term, mode: "insensitive" } },
      { userEmail: { contains: term, mode: "insensitive" } },
    ];
  }

  // Platform filter
  if (platforms.length) {
    where.platform = { in: platforms };
  }

  // --- Query ---
  const [rows, total] = await Promise.all([
    safeFindMany({
      where,
      orderBy: { [sort]: dir },
      take,
      skip,
      include: {
        Account: false, // flip to true if you need related data
      },
    }),
    safeCount({ where }),
  ]);

  return NextResponse.json({ rows, total });
}

/* ------------------------------------------------------------------ */
/*  No POST / PUT / DELETE  –  read-only                              */
/* ------------------------------------------------------------------ */
