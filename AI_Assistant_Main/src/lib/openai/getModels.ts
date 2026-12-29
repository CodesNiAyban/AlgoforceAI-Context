// src/lib/openai/getModels.ts
import { OpenAI } from "openai";

export async function getOpenAIModels(apiKey?: string) {
  const key = apiKey || process.env.OPENAI_API_KEY;
  if (!key) throw new Error("Missing OpenAI API key");
  const openai = new OpenAI({ apiKey: key });
  const res = await openai.models.list();
  // Only return GPT models
  return res.data.filter(
    (m) => m.id.startsWith("gpt-") || m.id.startsWith("ft"),
  );
}
