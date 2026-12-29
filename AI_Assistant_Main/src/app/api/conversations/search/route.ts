// app/api/conversations/search/route.ts
// Admin behaviour:
// - admin + no ?userId => search ALL users
// - admin + ?userId=X  => search only X
// Regular user => search only self

import prisma from "@/lib/db/prisma";
import { auth } from "@clerk/nextjs/server";
import type { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";

const looksLikeId = (s: string) => /^[0-9a-fA-F]{24}$/.test(s);

export async function GET(req: NextRequest) {
  const { userId: currentUserId, sessionClaims } = await auth();
  if (!currentUserId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") || "").trim();
  const limit = Math.max(
    1,
    Math.min(100, Number(searchParams.get("limit") || 25)),
  );
  const cursor = searchParams.get("cursor");
  const requestedUserIdRaw = (searchParams.get("userId") || "").trim();

  if (!q) return NextResponse.json({ items: [], nextCursor: null });

  const role = String(sessionClaims?.role ?? "")
    .toLowerCase()
    .trim();
  const isAdmin = role === "admin";

  // Impersonation scope
  const requestedUserId = requestedUserIdRaw.length ? requestedUserIdRaw : null;

  // Visibility scope:
  // - regular user => only self
  // - admin + userId => only that user
  // - admin + no userId => ALL (no userId filter)
  const scopeByUserId: string | null = !isAdmin
    ? currentUserId
    : requestedUserId
      ? requestedUserId
      : null;

  // ---- Conversation hits
  const orFilters: Prisma.ConversationWhereInput[] = [
    { title: { contains: q, mode: "insensitive" } },
    { messages: { some: { content: { contains: q, mode: "insensitive" } } } },
  ];
  if (looksLikeId(q)) orFilters.push({ id: q });

  const convWhere: Prisma.ConversationWhereInput = {
    ...(scopeByUserId ? { userId: scopeByUserId } : {}),
    OR: orFilters,
    updatedAt: cursor ? { lt: new Date(cursor) } : undefined,
  };

  const conversations = await prisma.conversation.findMany({
    where: convWhere,
    orderBy: { updatedAt: "desc" },
    take: limit,
    select: {
      id: true,
      title: true,
      model: true,
      updatedAt: true,
      userId: true, // ownerId for display
      messages: {
        where: { content: { contains: q, mode: "insensitive" } },
        orderBy: { timestamp: "desc" },
        take: 1,
        select: { id: true, content: true },
      },
    },
  });

  // ---- Message hits
  const msgWhere: Prisma.MessageWhereInput = {
    ...(scopeByUserId
      ? { conversation: { is: { userId: scopeByUserId } } }
      : {}), // admin-all => no user filter
    OR: looksLikeId(q)
      ? [{ id: q }, { content: { contains: q, mode: "insensitive" } }]
      : [{ content: { contains: q, mode: "insensitive" } }],
    timestamp: cursor ? { lt: new Date(cursor) } : undefined,
  };

  const messages = await prisma.message.findMany({
    where: msgWhere,
    orderBy: { timestamp: "desc" },
    take: limit,
    select: {
      id: true,
      content: true,
      timestamp: true,
      conversationId: true,
      conversation: {
        select: { title: true, model: true, updatedAt: true, userId: true },
      },
    },
  });

  // If exact message id, prioritize it (only if within scope)
  if (looksLikeId(q)) {
    const exact = await prisma.message.findUnique({
      where: { id: q },
      select: {
        id: true,
        content: true,
        timestamp: true,
        conversationId: true,
        conversation: {
          select: { title: true, model: true, updatedAt: true, userId: true },
        },
      },
    });
    if (
      exact &&
      (!scopeByUserId || exact.conversation?.userId === scopeByUserId)
    ) {
      messages.unshift(exact);
    }
  }

  type Hit = {
    id: string;
    title: string | null;
    model: string | null;
    messages: { content: string }[];
    type: "conversation" | "chat";
    conversationId?: string;
    updatedAt: Date;
    messageId?: string | null;
    ownerId?: string | null;
    _ts: Date;
  };

  const convHits: Hit[] = conversations.map((c) => ({
    id: c.id,
    title: c.title ?? null,
    model: c.model ?? null,
    messages: c.messages,
    type: "conversation",
    updatedAt: c.updatedAt,
    ownerId: c.userId,
    messageId: c.messages[0]?.id ?? null,
    _ts: c.updatedAt,
  }));

  const chatHits: Hit[] = messages.map((m) => ({
    id: m.id,
    title: m.conversation?.title ?? null,
    model: m.conversation?.model ?? null,
    messages: [{ content: m.content }],
    type: "chat",
    conversationId: m.conversationId,
    updatedAt: m.conversation?.updatedAt ?? m.timestamp,
    ownerId: m.conversation?.userId ?? null,
    messageId: m.id,
    _ts: m.timestamp,
  }));

  const merged = [...convHits, ...chatHits]
    .sort((a, b) => b._ts.getTime() - a._ts.getTime())
    .slice(0, limit);

  const nextCursor = merged.length
    ? merged[merged.length - 1]._ts.toISOString()
    : null;

  const items = merged.map((h) => ({
    id: h.id,
    title: h.title,
    model: h.model,
    messages: h.messages,
    type: h.type,
    conversationId: h.conversationId,
    updatedAt: h.updatedAt.toISOString(),
    messageId: h.messageId,
    ownerId: h.ownerId ?? null,
  }));

  return NextResponse.json({ items, nextCursor });
}
