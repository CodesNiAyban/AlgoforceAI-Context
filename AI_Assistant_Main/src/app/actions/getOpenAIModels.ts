"use server";

import { getOpenAIModels } from "@/lib/openai/getModels";

// This server action simply invokes your existing helper and returns its array.
export async function fetchModels(): Promise<{ id: string }[]> {
  return await getOpenAIModels();
}
