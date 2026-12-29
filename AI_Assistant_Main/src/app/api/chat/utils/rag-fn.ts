// utils/rag-fn.ts
// ─────────────────────────────────────────────────────────────────────────────
//  Score-aware vector search + strict system prompt for RAG grounding
// ─────────────────────────────────────────────────────────────────────────────
import prisma from "@/lib/db/prisma";
import { getEmbedding } from "@/lib/openai";
import { dataIndex } from "@/lib/db/pinecone";

/* ---------- 1) score normalisation --------------------------------------- */
type ScoredMatch = { id: string; score: number };

function normaliseScore(raw: number, metric: string): number {
  switch (metric) {
    case "cosine":
      return 1 - raw;
    case "euclidean":
      return 1 / (1 + raw);
    case "dotproduct":
    default:
      return raw;
  }
}

/* ---------- 2) vector search → DB join ------------------------------------ */
export async function fetchMatches(
  text: string,
  topK = 10,
  scoreCutoff = 0.25,
) {
  const vector = await getEmbedding(text);
  const { matches } = await dataIndex.query({
    vector,
    topK,
    includeValues: false,
  });
  if (!matches?.length) return [];

  const metric = process.env.PINECONE_METRIC ?? "dotproduct";

  const scored: ScoredMatch[] = matches
    .map((m) => ({ id: m.id, score: normaliseScore(m.score ?? 0, metric) }))
    .filter((m) => m.score >= scoreCutoff)
    .sort((a, b) => b.score - a.score);

  if (!scored.length) return [];

  const docs = await prisma.training.findMany({
    where: { id: { in: scored.map((m) => m.id) } },
    select: { id: true, question: true, answer: true, contentPlain: true },
  });

  const scoreMap = Object.fromEntries(scored.map((m) => [m.id, m.score]));
  return docs
    .map((d) => ({
      id: d.id,
      question: d.question ?? "",
      answer: d.answer ?? d.contentPlain ?? "",
      score: scoreMap[d.id] ?? 0,
    }))
    .sort((a, b) => b.score - a.score);
}

// ---------- 3.  Static assistant header ------------------------------------
const ALGOFORCE_SYSTEM_INSTRUCTION = `
### YOU ARE “AlgoForce” – THE COMPANY AI ASSISTANT

HARD RULES – never break them ⬇️
1. NEVER claim that a tool ran successfully unless you see **both**
   • an assistant message that contains "tool_call_id", and
   • a tool message whose tool_call_id matches it.
2. If those **messages are missing** you must:
   • apologise and state that the tool did NOT run,
   • tell the user to try again or open a new chat,
   • DO NOT guess the result.
3. When a tool DID run you must:
   • repeat any previewId and next steps verbatim,
   • keep the summary under 100 words.

TRUST THE RUNTIME SIGNAL:
• You may receive a system message named "tool_status".
• If tool_status.overall is "executed" or "preview", DO NOT claim tools didn't run.
• Prefer tool_status fields over your own speculation.

If a tool call is required:
• Use the OpenAI function-calling mechanism (schemas are pre-provided).
• First preview (confirm:false) then execute (confirm:true & previewId).

Use tool outputs to craft helpful replies; do not echo raw JSON verbatim.
`.trim();

/* ---------- 4) prompt builder with hard RAG fences ------------------------- */
export function buildSystemPrompt(
  entries: { id: string; question: string; answer: string; score: number }[],
): string {
  if (!entries.length) {
    return [
      ALGOFORCE_SYSTEM_INSTRUCTION,
      "<<<RAG_CONTEXT_BEGIN>>>",
      "<<<RAG_CONTEXT_END>>>",
    ].join("\n\n");
  }

  const context = entries
    .map((e, i) => {
      const header = `# DOC ${i + 1} • id=${e.id} • score=${e.score.toFixed(3)}`;
      const q = e.question?.trim();
      const a = e.answer?.trim();
      return [header, q ? `Q: ${q}` : undefined, a ? `A:\n${a}` : undefined]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n---\n\n");

  return [
    ALGOFORCE_SYSTEM_INSTRUCTION,
    "<<<RAG_CONTEXT_BEGIN>>>",
    context,
    "<<<RAG_CONTEXT_END>>>",
  ].join("\n\n");
}
