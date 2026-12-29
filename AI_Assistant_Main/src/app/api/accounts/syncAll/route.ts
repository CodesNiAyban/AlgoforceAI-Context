import { syncAccount, toRow } from "@/lib/redis/sync";
import { rejectIfNotAdmin } from "@/lib/role";
import { auth } from "@clerk/nextjs/server";
import { PrismaClient } from "@prisma/client";
import { NextResponse } from "next/server";

const prisma = new PrismaClient();

export async function POST() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  const accounts = await prisma.account.findMany({
    where: { userId },
    select: { id: true, redisName: true, binanceName: true },
  });

  const rows = [];

  for (const a of accounts) {
    await syncAccount(prisma, a.id, a.redisName, a.binanceName);
    const full = await prisma.account.findUnique({
      where: { id: a.id },
      include: { pairs: true },
    })!;
    rows.push(toRow(full!));
  }

  return NextResponse.json({ rows, synced: rows.length }, { status: 200 });
}
