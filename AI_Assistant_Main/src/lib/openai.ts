// ───────────────────────────────────────────────────────────────────────────────
// lib/openai.ts
// Centralised OpenAI helper
// ───────────────────────────────────────────────────────────────────────────────
import OpenAI from "openai";

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) throw new Error("OPENAI_API_KEY is not set");

const openai = new OpenAI({ apiKey });
export default openai;

/**
 * Generate a text embedding
 */
export async function getEmbedding(text: string) {
  const { data } = await openai.embeddings.create({
    model: "text-embedding-3-small",
    input: text,
  });

  const embedding = data[0]?.embedding;
  if (!embedding) throw new Error("Error generating embedding");

  return embedding;
}
