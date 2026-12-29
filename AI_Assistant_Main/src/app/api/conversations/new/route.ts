// app/api/new-conversation/route.ts
import { NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { auth } from "@clerk/nextjs/server";
import OpenAI from "openai";
import { newConversationSchema } from "@/lib/validation/newConversation";
import { rejectIfNotAdmin } from "@/lib/role";

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });

async function generateTitleFromInput(
  input: string,
  selectedModel: string,
): Promise<string> {
  try {
    const completion = await openai.chat.completions.create({
      model: selectedModel,
      messages: [
        {
          role: "system",
          content: [
            "You are AlgoForce’s AI chat title generator. Algoforce is a trading company that builds AI tools for traders.",
            "Given the user's first message, produce a concise title in no more than three words.",
            "Do not include quotes or any punctuation at the end.",
            "If the message is under two words or lacks context, add brief context to stay descriptive.",
          ].join(" "),
        },
        { role: "user", content: input },
      ],
      max_tokens: 16,
    });

    const text = completion.choices[0]?.message?.content?.trim();
    if (text) return text;
  } catch {
    // fallback below
  }
  const raw = input.replace(/\s+/g, " ").trim();
  return raw.length <= 32 ? raw : raw.slice(0, 32) + "…";
}

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  const asUser = url.searchParams.get("asUser") || undefined;

  let targetUserId = userId;
  if (asUser) {
    const forbidden = await rejectIfNotAdmin();
    if (forbidden) return forbidden;
    targetUserId = asUser;
  }

  const payload = await req.json();
  const parsed = newConversationSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.format() },
      { status: 400 },
    );
  }

  const { input, selectedModel } = parsed.data;

  let title = input?.trim() || "";
  if (input) {
    title = await generateTitleFromInput(input, selectedModel);
  }
  if (!title) title = "New Chat";

  const conversation = await prisma.conversation.create({
    data: {
      userId: targetUserId,
      title,
      model: selectedModel,
      updatedAt: new Date(),
    },
  });

  return NextResponse.json({ id: conversation.id });
}
