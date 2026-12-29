import { htmlToPlainText } from "@/app/utils/html";
import { dataIndex } from "@/lib/db/pinecone";
import prisma from "@/lib/db/prisma";
import { getEmbedding } from "@/lib/openai";
import { rejectIfNotAdmin } from "@/lib/role";
import {
  createTrainingSchema,
  deleteTrainingsSchema,
  getTrainingsSchema,
} from "@/lib/validation/training";
import { auth } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import he from "he";
import { NextRequest, NextResponse } from "next/server";

/* ─────────────────────────────────────────────── GET ─────────────────────────────────────────────── */

export async function GET(req: NextRequest) {
  const { userId } = await auth();
  if (!userId)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  const raw = Object.fromEntries(req.nextUrl.searchParams.entries());
  const parsed = getTrainingsSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const {
    take: rawTake,
    skip: rawSkip = 0,
    q,
    types = [],
    sort,
    dir,
  } = parsed.data;

  // Defaults & clamps
  const DEFAULT_PAGE_SIZE = 20;
  const HARD_MAX = 100;

  const take = Math.max(1, Math.min(rawTake ?? DEFAULT_PAGE_SIZE, HARD_MAX));
  const skip = Math.max(0, rawSkip);

  // WHERE
  let where: Prisma.TrainingWhereInput = { userId };

  if (q?.trim()) {
    const term = q.trim();
    const likeNeedle = term.replace(/[%_\\]/g, (m) => `\\${m}`);
    const naked = term.replace(/[<>]/g, "");
    const htmlEnc = he.encode(term);
    const ci = (s: string) => ({ contains: s, mode: "insensitive" as const });
    const isHex24 = /^[0-9a-fA-F]{24}$/.test(term);

    const orClauses: Prisma.TrainingWhereInput[] = [
      { question: ci(naked) },
      ...(isHex24 ? [{ id: term }] : []),
      { contentPlain: ci(naked) },
      { contentPlain: ci(likeNeedle) },
      { answer: ci(naked) },
      { answer: ci(htmlEnc) },
    ];

    where = { ...where, AND: [{ OR: orClauses }] };
  }

  if (types.length) where = { ...where, type: { in: types } };

  // Count first to bound skip
  const total = await prisma.training.count({ where });
  const safeSkip = Math.min(skip, Math.max(0, Math.max(0, total - 1))); // don’t skip past end

  // Validate sort defensively (fallback to createdAt desc)
  const ALLOWED_SORT: Array<keyof Prisma.TrainingOrderByWithRelationInput> = [
    "createdAt",
    "updatedAt",
    "type",
    "question",
    "id",
  ];
  const safeSort = (ALLOWED_SORT as string[]).includes(sort)
    ? sort
    : "createdAt";
  const safeDir: Prisma.SortOrder = dir === "asc" ? "asc" : "desc";

  const rows = await prisma.training.findMany({
    where,
    orderBy: [{ [safeSort]: safeDir }, { id: "asc" }], // deterministic tie-breaker
    take,
    skip: safeSkip,
  });

  const pageIndex = Math.floor(safeSkip / take);
  const pageSize = take;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return NextResponse.json({
    rows,
    total,
    meta: {
      pageIndex,
      pageSize,
      pageCount,
      hasPrev: pageIndex > 0,
      hasNext: pageIndex < pageCount - 1,
      sort: safeSort,
      dir: safeDir,
    },
  });
}

/* ─────────────────────────────────────── POST ─────────────────────────────────────── */

export async function POST(req: NextRequest) {
  const { userId } = await auth();

  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const forbidden = await rejectIfNotAdmin();

  if (forbidden) return forbidden;

  const body = await req.json();

  const parsed = createTrainingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  const { type, question, answer } = parsed.data;
  const contentPlain = he.decode(htmlToPlainText(answer ?? ""));

  try {
    // 1) Create training record in Prisma
    const training = await prisma.training.create({
      data: { type, question, answer, contentPlain, userId },
    });

    // 2) Generate embedding and upsert into Pinecone
    const embedding = await getEmbedding(
      `${type}\n\n${question}\n\n${answer ?? ""}`,
    );

    await dataIndex.upsert([
      {
        id: training.id,
        values: embedding,
        metadata: { userId, type },
      },
    ]);

    // 3) Return the newly created training
    return NextResponse.json(training, { status: 201 });
  } catch (err) {
    console.error("POST /api/train failed:", err);
    return NextResponse.json(
      { error: (err as Error).message ?? "Internal error" },
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
}

export async function DELETE(req: Request) {
  const { userId } = await auth();

  if (!userId)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  const body = await req.json();
  const parsed = deleteTrainingsSchema.safeParse(body);

  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const { ids } = parsed.data;

  // Fetch the rows that will be deleted (we need their content for the tombstone).
  const doomed = await prisma.training.findMany({
    where: { id: { in: ids }, userId },
  });
  if (!doomed.length) return NextResponse.json({ deleted: 0 });

  // Build the tombstone inserts.
  const tombstones = doomed.map((row) => ({
    entityType: "Training" as const,
    entityId: row.id,
    snapshot: row,
    deletedAt: new Date(),
  }));

  try {
    /* ------------------------------------------------------------ */
    /*  ATOMIC SECTION – this commits only if both succeed          */
    /* ------------------------------------------------------------ */
    await prisma.$transaction(async (tx) => {
      // 1) Save tombstone first
      await tx.tombstone.createMany({ data: tombstones });

      // 2) Only after tombstones exist, delete the originals
      await tx.training.deleteMany({
        where: { id: { in: ids }, userId },
      });
    });
    /* ------------------------------------------------------------ */
    /*  Non-DB side-effect (Pinecone). If this throws, DB stays put */
    /* ------------------------------------------------------------ */
    await dataIndex.deleteMany(ids);

    return NextResponse.json({ deleted: ids.length });
  } catch (err) {
    console.error("DELETE /api/train failed:", err);
    return NextResponse.json(
      { error: (err as Error).message ?? "Internal error" },
      { status: 500 },
    );
  }
}
