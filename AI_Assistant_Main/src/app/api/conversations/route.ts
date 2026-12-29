import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import prisma from "@/lib/db/prisma";
import { auth } from "@clerk/nextjs/server";
import { rejectIfNotAdmin } from "@/lib/role";

function clampInt(
  raw: string | null,
  min: number,
  max: number,
  fallback: number,
) {
  const n = Number(raw);
  if (Number.isFinite(n)) return Math.max(min, Math.min(max, Math.trunc(n)));
  return fallback;
}

export async function GET(request: NextRequest) {
  const { userId: currentUserId } = await auth();
  if (!currentUserId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const url = new URL(request.url);
  const limit = clampInt(url.searchParams.get("limit"), 1, 100, 30);
  const cursor = url.searchParams.get("cursor") || undefined;

  // Canonical impersonation param
  const requestedUserId = url.searchParams.get("userId") || undefined;

  let targetUserId = currentUserId;

  if (requestedUserId && requestedUserId !== currentUserId) {
    // Only check admin when impersonating someone else
    const forbidden = await rejectIfNotAdmin();
    if (forbidden) return forbidden;
    targetUserId = requestedUserId;
  }

  const rows = await prisma.conversation.findMany({
    where: { userId: targetUserId }, // change to { ownerId: targetUserId } if your schema differs
    orderBy: { updatedAt: "desc" },
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      title: true,
      model: true,
      updatedAt: true,
      messages: {
        take: 1,
        orderBy: { timestamp: "asc" }, // earliest as preview
        select: { content: true },
      },
    },
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, -1) : rows;
  const items = page.map((c) => ({
    id: c.id,
    title: c.title ?? undefined,
    model: c.model ?? undefined,
    updatedAt:
      c.updatedAt instanceof Date
        ? c.updatedAt.toISOString()
        : String(c.updatedAt),
    firstMessage: c.messages[0]?.content ?? "",
  }));
  const nextCursor = hasMore ? rows[rows.length - 1]!.id : null;

  return NextResponse.json({ items, nextCursor });
}
