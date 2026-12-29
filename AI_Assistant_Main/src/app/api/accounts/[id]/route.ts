// app/api/accounts/[id]/route.ts
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { PrismaClient, Prisma, Account, Pairs } from "@prisma/client";

import { syncAccount, toRow } from "@/lib/redis/sync";
import {
  UpdateAccountInput,
  updateAccountSchema,
} from "@/lib/validation/account";
import { rejectIfNotAdmin } from "@/lib/role";

const prisma = new PrismaClient();

/* helper */
interface Row extends Account {
  pairs: Pairs[];
  hasKey: boolean;
  hasSecret: boolean;
}

const row = (a: Account & { pairs: Pairs[] }): Row => toRow(a);

// Next.js 15: context.params is a Promise
type Context = { params: Promise<{ id: string }> };

/* ------------- GET ------------- */
export async function GET(_req: NextRequest, { params }: Context) {
  const { id } = await params;

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  const acc = await prisma.account.findUnique({
    where: { id, userId },
    include: { pairs: true },
  });

  if (!acc) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json(row(acc), { status: 200 });
}

/* ------------- PATCH ------------ */
export async function PATCH(req: NextRequest, { params }: Context) {
  const { id } = await params;

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  try {
    const body: unknown = await req.json();
    const obj = body as Record<string, unknown>;

    const parsed: UpdateAccountInput = updateAccountSchema.parse({
      ...obj,
      id,
    });

    const data: Prisma.AccountUncheckedUpdateInput = {};

    (
      [
        "binanceName",
        "redisName",
        "dbName",
        "strategy",
        "leverage",
        "balance",
      ] as const
    ).forEach((k) => {
      if (parsed[k] !== undefined) {
        data[k] = parsed[k] as never;
      }
    });

    // Keep key/secret in sync if redisName changes
    if (parsed.redisName !== undefined) {
      data.keyName = `${parsed.redisName}_key`;
      data.secretName = `${parsed.redisName}_secret`;
    }

    const acc = await prisma.account.update({
      where: { id, userId },
      data,
    });

    await syncAccount(prisma, acc.id, acc.redisName, acc.binanceName);

    const fresh = await prisma.account.findUniqueOrThrow({
      where: { id },
      include: { pairs: true },
    });

    return NextResponse.json(row(fresh), { status: 200 });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("PATCH /api/accounts/[id] error", err);
    const msg = err instanceof Error ? err.message : "Bad Request";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

/* ------------- DELETE ---------- */
export async function DELETE(_req: NextRequest, { params }: Context) {
  const { id } = await params;

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  const acc = await prisma.account.findUnique({
    where: { id, userId },
  });

  if (!acc) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // No transaction for the same reason as bulk delete
  await prisma.tradingOrder.deleteMany({
    where: { accountId: acc.id },
  });

  await prisma.pairs.deleteMany({
    where: { accountId: acc.id },
  });

  await prisma.account.delete({
    where: { id: acc.id },
  });

  return NextResponse.json({ ok: true }, { status: 200 });
}
