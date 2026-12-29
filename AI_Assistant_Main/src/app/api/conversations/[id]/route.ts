// app/api/conversations/[id]/route.ts
import { z } from "zod";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import prisma from "@/lib/db/prisma";
import { auth } from "@clerk/nextjs/server";
import { rejectIfNotAdmin } from "@/lib/role";

const updateTitleSchema = z.object({
  title: z.string().min(1, { message: "Title must be a non-empty string" }),
});

function isPrismaNotFound(error: unknown): error is { code: string } {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as Record<string, unknown>).code === "P2025"
  );
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const { id } = params;

  const raw = await request.json().catch(() => null);
  if (raw === null) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const result = updateTitleSchema.safeParse(raw);
  if (!result.success) {
    const message = result.error.errors.map((e) => e.message).join("; ");
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const { title } = result.data;

  try {
    // Check ownership
    const convo = await prisma.conversation.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!convo) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 },
      );
    }

    if (convo.userId !== userId) {
      // Not owner → must be admin
      const forbidden = await rejectIfNotAdmin();
      if (forbidden) return forbidden;
    }

    const updated = await prisma.conversation.update({
      where: { id },
      data: { title: title.trim() },
      select: { id: true, title: true },
    });
    return NextResponse.json(updated);
  } catch (error: unknown) {
    if (isPrismaNotFound(error)) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 },
      );
    }
    console.error("Error updating conversation title:", error);
    const message =
      error instanceof Error ? error.message : "Internal server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
