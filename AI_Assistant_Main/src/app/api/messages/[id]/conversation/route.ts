// /app/api/messages/[id]/conversation/route.ts
import prisma from "@/lib/db/prisma";
import { rejectIfNotAdmin } from "@/lib/role";
import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

export async function GET(
  _req: Request,
  { params }: { params: { id: string } },
) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const { id } = params;

  const msg = await prisma.message.findUnique({
    where: { id },
    select: {
      conversationId: true,
      conversation: { select: { userId: true } },
    },
  });

  if (!msg) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const ownerId = msg.conversation?.userId;
  const isOwner = ownerId === userId;

  if (!isOwner) {
    const forbidden = await rejectIfNotAdmin();
    if (forbidden) return forbidden;
  }

  return NextResponse.json({
    conversationId: msg.conversationId,
    ownerId, 
  });
}
