// app/api/chat/[id]/route.ts
import prisma from "@/lib/db/prisma";
import { NextResponse } from "next/server";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  let conv;
  try {
    conv = await prisma.conversation.findUnique({
      where: { id },
      include: {
        messages: { orderBy: { timestamp: "asc" } },
      },
    });
  } catch (error: unknown) {
    console.error("Database error in GET /api/chat/[id]:", error);
    return NextResponse.json(
      { error: "Database connection error" },
      { status: 500 },
    );
  }

  if (!conv) {
    return NextResponse.json(
      { error: "Conversation not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({
    messages: conv.messages,
    model: conv.model,
    title: conv.title,
  });
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  /* 1. Load conversation + all its messages so we can snapshot them */
  const conv = await prisma.conversation.findUnique({
    where: { id },
    include: { messages: { orderBy: { timestamp: "asc" } } },
  });

  if (!conv) {
    return NextResponse.json(
      { error: "Conversation not found" },
      { status: 404 },
    );
  }

  /* 2. Build tombstone rows */
  const tombstones = [
    {
      entityType: "Conversation" as const,
      entityId: conv.id,
      snapshot: {
        ...conv,
        // we’ll keep the message IDs only—full text is in their own tombstones
        messages: conv.messages.map((m) => m.id),
      },
      deletedAt: new Date(),
    },
    ...conv.messages.map((m) => ({
      entityType: "Message" as const,
      entityId: m.id,
      snapshot: m,
      deletedAt: new Date(),
    })),
  ];

  try {
    /* 3. Atomic section: write tombstones, then delete originals */
    await prisma.$transaction(async (tx) => {
      await tx.tombstone.createMany({ data: tombstones });
      await tx.message.deleteMany({ where: { conversationId: id } });
      await tx.conversation.delete({ where: { id } });
    });

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("Error deleting conversation:", error);

    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code: unknown }).code === "P2025"
    ) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to delete conversation", details: String(error) },
      { status: 500 },
    );
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const data = await req.json();
    const { id } = await params;

    // We’ll allow updating either `model` (gpt-…) or `title` (string)
    const updateData: { model?: string; title?: string } = {};
    if (data.model && typeof data.model === "string") {
      updateData.model = data.model;
    }
    if (data.title && typeof data.title === "string") {
      updateData.title = data.title;
    }
    if (!updateData.model && !updateData.title) {
      return NextResponse.json(
        { error: "Missing or invalid model/title" },
        { status: 400 },
      );
    }

    const updated = await prisma.conversation.update({
      where: { id },
      data: updateData,
    });

    return NextResponse.json({
      success: true,
      model: updated.model,
      title: updated.title,
    });
  } catch (err) {
    return NextResponse.json(
      { error: "Failed to update conversation", details: String(err) },
      { status: 500 },
    );
  }
}
