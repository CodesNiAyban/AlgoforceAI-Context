import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { PrismaClient } from "@prisma/client";
import { syncAccount, toRow } from "@/lib/redis/sync";
import { rejectIfNotAdmin } from "@/lib/role";

const prisma = new PrismaClient();

/* POST /api/accounts/:id/sync */
export async function POST(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  const acc = await prisma.account.findUnique({
    where: { id: params.id, userId },
  });
  if (!acc) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { pairs } = await syncAccount(
    prisma,
    acc.id,
    acc.redisName,
    acc.binanceName,
  );

  const fresh = await prisma.account.findUnique({
    where: { id: params.id },
    include: { pairs: true },
  })!;

  return NextResponse.json({ ...toRow(fresh!), pairs }, { status: 200 });
}
