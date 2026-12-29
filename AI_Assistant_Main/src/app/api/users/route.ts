// app/api/users/route.ts
import prisma from "@/lib/db/prisma";
import { rejectIfNotAdmin } from "@/lib/role";
import { auth } from "@clerk/nextjs/server";
import type { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";

/* ---------------- shared helpers ---------------- */
const clamp = (n: number, min: number, max: number) =>
  Math.min(Math.max(n, min), max);
const toInt = (v: string | null, d: number) => {
  const n = Number(v ?? d);
  return Number.isFinite(n) ? n : d;
};
const norm = (s: unknown): string =>
  typeof s === "string" ? s : s == null ? "" : String(s);

const allowedSorts = [
  "lastActiveAt",
  "lastConversationAt",
  "lastMessageAt",
  "lastOrderAt",
  "messagesLast30d",
  "ordersLast30d",
  "totalConversations",
  "totalMessages",
  "totalUserMessages",
  "totalAssistantMsgs",
  "totalOrders",
  "totalOrdersSuccess",
  "totalOrdersFailed",
  "role",
  "lastSignInAt",
  "firstSeenAt",
  "createdAt",
  "updatedAt",
  "email",
  "username",
] as const;
type SortKey = (typeof allowedSorts)[number];

function buildOrderBy(
  sort: SortKey,
  dir: Prisma.SortOrder,
): Prisma.UserProfileOrderByWithRelationInput {
  switch (sort) {
    case "lastActiveAt":
      return { lastActiveAt: dir };
    case "lastConversationAt":
      return { lastConversationAt: dir };
    case "lastMessageAt":
      return { lastMessageAt: dir };
    case "lastOrderAt":
      return { lastOrderAt: dir };
    case "messagesLast30d":
      return { messagesLast30d: dir };
    case "ordersLast30d":
      return { ordersLast30d: dir };
    case "totalConversations":
      return { totalConversations: dir };
    case "totalMessages":
      return { totalMessages: dir };
    case "totalUserMessages":
      return { totalUserMessages: dir };
    case "totalAssistantMsgs":
      return { totalAssistantMsgs: dir };
    case "totalOrders":
      return { totalOrders: dir };
    case "totalOrdersSuccess":
      return { totalOrdersSuccess: dir };
    case "totalOrdersFailed":
      return { totalOrdersFailed: dir };
    case "role":
      return { role: dir };
    case "lastSignInAt":
      return { lastSignInAt: dir };
    case "firstSeenAt":
      return { firstSeenAt: dir };
    case "createdAt":
      return { createdAt: dir };
    case "updatedAt":
      return { updatedAt: dir };
    case "email":
      return { email: dir };
    case "username":
      return { username: dir };
    default:
      return { lastActiveAt: dir };
  }
}

/* ------------------------- GET (list) ------------------------- */
export async function GET(req: NextRequest) {
  const { userId } = await auth();
  if (!userId)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  const url = new URL(req.url);
  const take = clamp(toInt(url.searchParams.get("take"), 20), 1, 200);
  const skip = Math.max(toInt(url.searchParams.get("skip"), 0), 0);
  const sortParam = url.searchParams.get("sort") ?? "lastActiveAt";
  const dirParam = norm(url.searchParams.get("dir")).toLowerCase();
  const dir: Prisma.SortOrder = dirParam === "asc" ? "asc" : "desc";
  const q = norm(url.searchParams.get("q")).trim();

  const sort: SortKey = (allowedSorts as readonly string[]).includes(sortParam)
    ? (sortParam as SortKey)
    : "lastActiveAt";

  const ors: Prisma.UserProfileWhereInput[] = [];
  if (q) {
    ors.push(
      { email: { contains: q, mode: "insensitive" } },
      { username: { contains: q, mode: "insensitive" } },
      { firstName: { contains: q, mode: "insensitive" } },
      { lastName: { contains: q, mode: "insensitive" } },
      { role: { contains: q, mode: "insensitive" } },
    );
  }
  const where: Prisma.UserProfileWhereInput = ors.length ? { OR: ors } : {};
  const orderBy = buildOrderBy(sort, dir);

  const [total, rows] = await Promise.all([
    prisma.userProfile.count({ where }),
    prisma.userProfile.findMany({
      where,
      orderBy,
      skip,
      take,
      select: {
        id: true,
        clerkId: true,
        username: true,
        email: true,
        firstName: true,
        lastName: true,
        imageUrl: true,
        role: true,
        firstSeenAt: true,
        lastSignInAt: true,
        totalConversations: true,
        totalMessages: true,
        totalUserMessages: true,
        totalAssistantMsgs: true,
        totalOrders: true,
        totalOrdersSuccess: true,
        totalOrdersFailed: true,
        messagesLast30d: true,
        ordersLast30d: true,
        lastConversationAt: true,
        lastMessageAt: true,
        lastOrderAt: true,
        lastActiveAt: true,
        syncedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
  ]);

  return NextResponse.json({ rows, total });
}
