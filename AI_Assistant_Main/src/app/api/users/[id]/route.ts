// app/api/users/[id]/route.ts
import { auth, clerkClient } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { computeUserStats } from "@/app/utils/user-stats"; // adjust if needed
import { rejectIfNotAdmin } from "@/lib/role";

// Validate 24-hex for Mongo ObjectId
const isObjectId = (s: string) => /^[0-9a-fA-F]{24}$/.test(s);

// Works for Clerk SDK v5/v6 (function) and older (object)
async function getClerk() {
  const anyClient = clerkClient as unknown;
  return typeof anyClient === "function" ? await anyClient() : anyClient;
}

async function resolveClerkId(paramId: string): Promise<string | null> {
  // Try by Clerk ID first
  let profile = await prisma.userProfile.findFirst({
    where: { clerkId: paramId },
    select: { clerkId: true },
  });
  if (profile?.clerkId) return profile.clerkId;

  // If param looks like an ObjectId, try local id
  if (isObjectId(paramId)) {
    profile = await prisma.userProfile.findFirst({
      where: { id: paramId },
      select: { clerkId: true },
    });
    if (profile?.clerkId) return profile.clerkId;
  }
  return null;
}

// PATCH /api/users/[id] — recompute stats + bump syncedAt
export async function PATCH(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { userId } = await auth();
  if (!userId)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  const { id } = await ctx.params;
  const rawId = String(id || "").trim();
  if (!rawId)
    return NextResponse.json({ error: "Missing id" }, { status: 400 });

  const clerkId = await resolveClerkId(rawId);
  if (!clerkId)
    return NextResponse.json({ error: "User not found" }, { status: 404 });

  const stats = await computeUserStats(clerkId);

  const updated = await prisma.userProfile.update({
    where: { clerkId },
    data: { ...stats, syncedAt: new Date() },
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
  });

  return NextResponse.json({ ok: true, profile: updated });
}

// DELETE /api/users/[id] — delete Mongo profile + Clerk user (admin-only; cannot delete admin targets)
export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  // Caller must be admin
  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  const { id } = await ctx.params;
  const rawId = String(id || "").trim();
  if (!rawId)
    return NextResponse.json({ error: "Missing id" }, { status: 400 });

  const clerkId = await resolveClerkId(rawId);
  if (!clerkId)
    return NextResponse.json({ error: "User not found" }, { status: 404 });

  // Target must not be an admin
  const target = await prisma.userProfile.findUnique({
    where: { clerkId },
    select: { role: true },
  });
  if (target?.role?.toLowerCase() === "admin") {
    return NextResponse.json(
      { error: "Cannot delete an admin user" },
      { status: 403 },
    );
  }

  let deletedLocal = false;
  let deletedClerk = false;

  // 1) Delete local profile
  try {
    await prisma.userProfile.delete({ where: { clerkId } });
    deletedLocal = true;
  } catch {
    // already gone
  }

  // 2) Delete Clerk user
  try {
    const clerk = await getClerk();
    await clerk.users.deleteUser(clerkId);
    deletedClerk = true;
  } catch {
    // already gone
  }

  return NextResponse.json({ id: rawId, clerkId, deletedLocal, deletedClerk });
}
