// app/api/accounts/route.ts
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { Prisma, PrismaClient, Account, Pairs } from "@prisma/client";

import { rejectIfNotAdmin } from "@/lib/role";
import { syncAccount, toRow } from "@/lib/redis/sync";
import {
  CreateAccountInput,
  createAccountSchema,
  DeleteAccountsInput,
  deleteAccountsSchema,
} from "@/lib/validation/account";

const prisma = new PrismaClient();

/* ---------- helpers ---------- */
interface Row extends Account {
  pairs: Pairs[];
  hasKey: boolean;
  hasSecret: boolean;
}

const row = (a: Account & { pairs: Pairs[] }): Row => toRow(a);

/* ---------------- GET ---------------- */
export async function GET(request: NextRequest) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  const params = request.nextUrl.searchParams;
  const take = Number(params.get("take") ?? "10");
  const skip = Number(params.get("skip") ?? "0");
  const sort = params.get("sort") ?? "createdAt";
  const dir: "asc" | "desc" = params.get("dir") === "asc" ? "asc" : "desc";

  const accounts = await prisma.account.findMany({
    where: { userId },
    take,
    skip,
    include: { pairs: true },
    orderBy:
      sort === "pairs"
        ? { pairs: { _count: dir } }
        : sort === "creds"
          ? undefined // creds sorting in-memory below
          : ({ [sort]: dir } as Prisma.AccountOrderByWithRelationInput),
  });

  const rows: Row[] = accounts.map((acc) => {
    const keyEnv = process.env[`${acc.redisName}_key`.toUpperCase()];
    const secretEnv = process.env[`${acc.redisName}_secret`.toUpperCase()];

    return {
      ...toRow(acc),
      hasKey: Boolean(keyEnv),
      hasSecret: Boolean(secretEnv),
    };
  });

  if (sort === "creds") {
    rows.sort((a, b) => {
      const scoreA = Number(a.hasKey) + Number(a.hasSecret);
      const scoreB = Number(b.hasKey) + Number(b.hasSecret);
      return dir === "asc" ? scoreA - scoreB : scoreB - scoreA;
    });
  }

  const total = await prisma.account.count({ where: { userId } });

  return NextResponse.json({ rows, total }, { status: 200 });
}

/* ---------------- POST ---------------- */
export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  try {
    const payload: unknown = await req.json();

    const parsed = createAccountSchema.parse(payload) as CreateAccountInput;

    const keyName = `${parsed.redisName}_key`;
    const secretName = `${parsed.redisName}_secret`;

    const data: Prisma.AccountUncheckedCreateInput = {
      userId,
      binanceName: parsed.binanceName,
      redisName: parsed.redisName,
      dbName: parsed.dbName,
      keyName,
      secretName,
      strategy: parsed.strategy,
      balance: parsed.balance ?? 0,
      leverage: parsed.leverage ?? 1,
    };

    const acc = await prisma.account.create({ data });

    await syncAccount(prisma, acc.id, acc.redisName, acc.binanceName);

    const full = await prisma.account.findUniqueOrThrow({
      where: { id: acc.id },
      include: { pairs: true },
    });

    return NextResponse.json({ row: row(full) }, { status: 201 });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("POST /api/accounts error", err);
    const msg = err instanceof Error ? err.message : "Bad Request";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

/* ---------------- DELETE (bulk) ---------------- */
export async function DELETE(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  try {
    const body: unknown = await req.json();

    const { ids } = deleteAccountsSchema.parse(body) as DeleteAccountsInput;

    if (!ids.length) {
      return NextResponse.json({ error: "No IDs provided" }, { status: 400 });
    }

    // enforce user ownership even for admins
    const ownedIds = await prisma.account.findMany({
      where: { id: { in: ids }, userId },
      select: { id: true },
    });

    const ownedSet = new Set<string>(ownedIds.map((x) => x.id));
    const disallowed = ids.filter((id) => !ownedSet.has(id));

    if (disallowed.length > 0) {
      return NextResponse.json(
        { error: "Some IDs do not belong to this user", disallowed },
        { status: 403 },
      );
    }

    // IMPORTANT: no $transaction, do it sequentially to avoid P2014
    await prisma.tradingOrder.deleteMany({
      where: { accountId: { in: ids } },
    });

    await prisma.pairs.deleteMany({
      where: { accountId: { in: ids } },
    });

    await prisma.account.deleteMany({
      where: { id: { in: ids } },
    });

    return NextResponse.json({ deleted: ids.length, ids }, { status: 200 });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("DELETE /api/accounts error", err);
    const msg = err instanceof Error ? err.message : "Bad Request";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
