// src/app/api/train/[id]/route.ts
import prisma from "@/lib/db/prisma";
import { dataIndex } from "@/lib/db/pinecone";
import { getEmbedding } from "@/lib/openai";
import { updateTrainingSchema } from "@/lib/validation/training";
import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import { htmlToPlainText } from "@/app/utils/html";
import type { TrainingType, Prisma } from "@prisma/client";
import { rejectIfNotAdmin } from "@/lib/role";

/* ------------------------------------------------------------------ */
/*  UPDATE (PATCH)                                                    */
/* ------------------------------------------------------------------ */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  /* 1) Auth -------------------------------------------------------- */
  const { userId } = await auth();
  if (!userId)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden
  
  /* 0) Validate ---------------------------------------------------- */
  const { id } = await context.params;
  const body = await req.json();

  const parsed = updateTrainingSchema.safeParse({ id, ...body });
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  /* 2) Fetch original (for diff + rollback) ------------------------ */
  const original = await prisma.training.findUnique({
    where: { id, userId },
    select: { question: true, type: true, answer: true, contentPlain: true },
  });
  if (!original)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  /* 3) Prepare new values ----------------------------------------- */
  const { question, type, answer } = parsed.data;

  // If the caller omits a field, keep the existing value.
  const nextquestion = question ?? original.question;
  const nextType = type ?? original.type;
  const nextContent = answer ?? original.answer;

  const plain = htmlToPlainText(nextContent ?? "");
  const textForEmbedding = `${nextType}\n\n${nextquestion}\n\n${plain}`;

  /* 4) Build Prisma update payload (skip undefined fields) -------- */
  const updateData: Prisma.TrainingUpdateInput = {};
  if (question !== undefined) updateData.question = nextquestion;
  if (type !== undefined) updateData.type = nextType;
  if (answer !== undefined) {
    updateData.answer = nextContent;
    updateData.contentPlain = plain; // ← keep plain-text in sync
  }

  /* 5) Update DB --------------------------------------------------- */
  let updated;
  try {
    updated = await prisma.training.update({
      where: { id, userId },
      data: updateData,
    });
  } catch (dbErr) {
    console.error("DB update failed:", dbErr);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  /* 6) Upsert new embedding --------------------------------------- */
  try {
    const embedding = await getEmbedding(textForEmbedding);
    await dataIndex.upsert([
      {
        id: updated.id,
        values: embedding,
        metadata: { userId, type: updated.type },
      },
    ]);
  } catch (pineErr) {
    console.error("Pinecone upsert failed:", pineErr);

    /* Roll back DB change so API is transactionally safe */
    try {
      await prisma.training.update({
        where: { id, userId },
        data: {
          question: original.question,
          type: original.type as TrainingType,
          answer: original.answer,
          contentPlain: original.contentPlain,
        },
      });
    } catch (rollbackErr) {
      console.error("Rollback failed:", rollbackErr);
    }

    return NextResponse.json(
      { error: "Failed to index updated embedding" },
      { status: 500 },
    );
  }

  /* 7) Done -------------------------------------------------------- */
  return NextResponse.json(updated);
}
