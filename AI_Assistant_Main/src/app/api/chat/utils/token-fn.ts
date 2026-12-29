import prisma from "@/lib/db/prisma";
import { encoding_for_model, TiktokenModel, Tiktoken } from "tiktoken";
import { OA_Message } from "../types";

export const MODEL_TOKEN_LIMITS: Record<TiktokenModel, number> = {
  "gpt-3.5-turbo": 4096,
  "gpt-3.5-turbo-16k": 16384,
  "gpt-3.5-turbo-1106": 16385,
  "gpt-3.5-turbo-0301": 4096,
  "gpt-3.5-turbo-0613": 4096,
  "gpt-3.5-turbo-0125": 16385,
  "gpt-3.5-turbo-16k-0613": 16384,
  "gpt-3.5-turbo-instruct": 4096,
  "gpt-3.5-turbo-instruct-0914": 4096,

  "gpt-4": 8192,
  "gpt-4-0314": 8192,
  "gpt-4-0613": 8192,
  "gpt-4-32k": 32768,
  "gpt-4-32k-0314": 32768,
  "gpt-4-32k-0613": 32768,

  "gpt-4-1106-preview": 128000,
  "gpt-4-turbo": 128000,
  "gpt-4-turbo-2024-04-09": 128000,
  "gpt-4-turbo-preview": 128000,
  "gpt-4-0125-preview": 128000,
  "gpt-4-vision-preview": 128000,

  "gpt-4o": 128000,
  "gpt-4o-2024-05-13": 128000,
  "gpt-4o-2024-08-06": 128000,
  "gpt-4o-2024-11-20": 128000,
  "gpt-4o-mini": 128000,
  "gpt-4o-mini-2024-07-18": 128000,
  "gpt-4o-search-preview": 128000,
  "gpt-4o-search-preview-2025-03-11": 128000,
  "gpt-4o-mini-search-preview": 128000,
  "gpt-4o-mini-search-preview-2025-03-11": 128000,
  "gpt-4o-audio-preview": 128000,
  "gpt-4o-audio-preview-2024-12-17": 128000,
  "gpt-4o-audio-preview-2024-10-01": 128000,
  "gpt-4o-mini-audio-preview": 128000,
  "gpt-4o-mini-audio-preview-2024-12-17": 128000,

  "davinci-002": 16384,
  "babbage-002": 16384,
  "text-davinci-003": 4097,
  "text-davinci-002": 4097,
  "text-davinci-001": 4097,
  "text-curie-001": 2049,
  "text-babbage-001": 2049,
  "text-ada-001": 2049,
  davinci: 2049,
  curie: 2049,
  babbage: 2049,
  ada: 2049,
  "code-davinci-002": 8001,
  "code-davinci-001": 8001,
  "code-cushman-002": 2048,
  "code-cushman-001": 2048,
  "davinci-codex": 4096,
  "cushman-codex": 2048,
  "text-davinci-edit-001": 4097,
  "code-davinci-edit-001": 4097,
  "text-embedding-ada-002": 8191,
  "text-embedding-3-small": 8191,
  "text-embedding-3-large": 8191,
  "text-similarity-davinci-001": 2046,
  "text-similarity-curie-001": 2046,
  "text-similarity-babbage-001": 2046,
  "text-similarity-ada-001": 2046,
  "text-search-davinci-doc-001": 2046,
  "text-search-curie-doc-001": 2046,
  "text-search-babbage-doc-001": 2046,
  "text-search-ada-doc-001": 2046,
  "code-search-babbage-code-001": 2046,
  "code-search-ada-code-001": 2046,
  gpt2: 1024,

  // Azure aliases + new series
  "gpt-35-turbo": 4096,

  // o* / 4.1 / 4.5 families
  o1: 128000,
  "o1-2024-12-17": 128000,
  "o1-mini": 128000,
  "o1-mini-2024-09-12": 128000,
  "o1-preview": 128000,
  "o1-preview-2024-09-12": 128000,
  "o1-pro": 128000,
  "o1-pro-2025-03-19": 128000,

  o3: 128000,
  "o3-2025-04-16": 128000,
  "o3-mini": 128000,
  "o3-mini-2025-01-31": 128000,

  "o4-mini": 128000,
  "o4-mini-2025-04-16": 128000,

  "chatgpt-4o-latest": 128000,
  "gpt-4o-realtime": 128000,
  "gpt-4o-realtime-preview-2024-10-01": 128000,
  "gpt-4o-realtime-preview-2024-12-17": 128000,
  "gpt-4o-mini-realtime-preview": 128000,
  "gpt-4o-mini-realtime-preview-2024-12-17": 128000,

  "gpt-4.1": 1047576, // (keep your original value)
  "gpt-4.1-2025-04-14": 128000,
  "gpt-4.1-mini": 128000,
  "gpt-4.1-mini-2025-04-14": 128000,
  "gpt-4.1-nano": 128000,
  "gpt-4.1-nano-2025-04-14": 128000,

  "gpt-4.5-preview": 128000,
  "gpt-4.5-preview-2025-02-27": 128000,

  // ✅ You asked to “add gpt-4.1 here” — already present:
  "gpt-5": 128000,
  "gpt-5-2025-08-07": 0,
  "gpt-5-nano": 0,
  "gpt-5-nano-2025-08-07": 0,
  "gpt-5-mini": 0,
  "gpt-5-mini-2025-08-07": 0,
  "gpt-5-chat-latest": 0
};

/** Small in-memory cache so we do `encoding_for_model` only once per model. */
const tokenizerCache = new Map<string, Tiktoken>();

export function getEncoding(model: string): Tiktoken {
  const cached = tokenizerCache.get(model);
  if (cached) return cached;
  let enc: Tiktoken;
  try {
    enc = encoding_for_model(model as TiktokenModel);
  } catch {
    enc = encoding_for_model("gpt-4");
  }
  tokenizerCache.set(model, enc);
  return enc;
}

/** Coerce DB content (string | Buffer | Uint8Array | null | unknown) → string */
function toText(val: unknown): string {
  if (typeof val === "string") return val;
  if (val instanceof Uint8Array) {
    try {
      return new TextDecoder("utf-8").decode(val);
    } catch {
      // Fallback stringify; avoids type leaks into OpenAI message
      return Buffer.from(val).toString("utf8");
    }
  }
  if (val == null) return "";
  return String(val);
}

/** Extract textual content for counting (future-proof) */
function messageText(m: OA_Message): string {
  return typeof m.content === "string" ? m.content : "";
}

/** Rough OpenAI token accounting… */
export function countTokens(
  messages: readonly OA_Message[],
  model: string,
): number {
  const enc = getEncoding(model);
  let total = 2; // conversation priming
  for (const m of messages) {
    total += 4 + enc.encode(messageText(m)).length;
  }
  return total;
}

/* Prompt builder */

const DEFAULT_RESERVE_BASE = 2_048;
const MAX_FETCH = 200;
const PAGE_SIZE = 50;

function defaultReserveForModel(model: string): number {
  const m = model.toLowerCase();
  if (
    m.includes("gpt-4.1") ||
    m.startsWith("o1") ||
    m.startsWith("o3") ||
    m.startsWith("o4")
  ) {
    return Math.max(DEFAULT_RESERVE_BASE, 4_096);
  }
  if (m.includes("gpt-4o")) return Math.max(DEFAULT_RESERVE_BASE, 3_072);
  return DEFAULT_RESERVE_BASE;
}

// 2) overloads + implementation that always coerces to string
export function ensureFits(
  model: TiktokenModel,
  conversationId: string,
  userId: string | undefined,
  systemPrompt: string,
  reserve?: number,
  isAdmin?: boolean,
): Promise<OA_Message[]>;
export function ensureFits(
  model: TiktokenModel,
  conversationId: string,
  userId: string | undefined,
  systemPrompt: Uint8Array,
  reserve?: number,
  isAdmin?: boolean,
): Promise<OA_Message[]>;

// Implementation (single)
export function ensureFits(
  model: TiktokenModel,
  conversationId: string,
  userId: string | undefined,
  systemPrompt: string,
  reserve?: number,
  isAdmin?: boolean,
): Promise<OA_Message[]>;
export function ensureFits(
  model: TiktokenModel,
  conversationId: string,
  userId: string | undefined,
  systemPrompt: string,
  reserve?: number,
  isAdmin?: boolean,
): Promise<OA_Message[]>;

export async function ensureFits(
  model: TiktokenModel,
  conversationId: string,
  userId: string | undefined,
  systemPrompt: string | Uint8Array,
  reserve: number = defaultReserveForModel(model),
  isAdmin = false,
): Promise<OA_Message[]> {
  const enc = getEncoding(model);
  const hardLimit = MODEL_TOKEN_LIMITS[model] ?? 8192;
  const budget = Math.max(1, hardLimit - reserve);

  // ✅ Coerce once, and keep it typed as string
  const systemContent: string = toText(systemPrompt);
  const systemCost = 2 + 4 + enc.encode(systemContent).length;

  if (systemCost >= budget) {
    const allowed = Math.max(0, budget - (2 + 4));
    const sysTrim = enc
      .decode(enc.encode(systemContent).slice(0, allowed))
      .toString();
    // ✅ Create a typed variable; don't inline the literal
    const systemMsg: OA_Message = { role: "system", content: sysTrim };
    return [systemMsg];
  }

  const whereConv = isAdmin
    ? { id: conversationId }
    : { id: conversationId, userId };

  let fetched: { role: string | null; content: unknown }[] = [];
  let skip = 0;

  while (fetched.length < MAX_FETCH) {
    const page = await prisma.conversation.findFirst({
      where: whereConv,
      select: {
        messages: {
          orderBy: { timestamp: "desc" },
          skip,
          take: PAGE_SIZE,
          select: { role: true, content: true },
        },
      },
    });
    const batch = page?.messages ?? [];
    if (batch.length === 0) break;

    fetched = fetched.concat(
      batch as { role: string | null; content: unknown }[],
    );
    skip += PAGE_SIZE;

    if (fetched.length >= PAGE_SIZE && fetched.length >= MAX_FETCH / 2) break;
  }

  if (fetched.length === 0) {
    const systemMsg: OA_Message = { role: "system", content: systemContent }; // ✅ typed var
    return [systemMsg];
  }

  const recent = fetched
    .filter(
      (m) =>
        !(
          m.role === "assistant" &&
          toText(m.content) === "❌ Something went wrong"
        ),
    )
    .reverse();

  const msgCost = recent.map((m) => 4 + enc.encode(toText(m.content)).length);

  let total = systemCost;
  let from = recent.length;

  for (let i = recent.length - 1; i >= 0; i--) {
    const next = msgCost[i];
    if (total + next > budget) break;
    total += next;
    from = i;
  }

  let lastUserIdx = -1;
  for (let i = recent.length - 1; i >= 0; i--) {
    if (recent[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx !== -1) {
    const needFrom = Math.max(0, lastUserIdx - 1);
    if (from > needFrom) from = needFrom;
  }

  // ✅ Build the system message as a typed variable
  const systemMsg: OA_Message = { role: "system", content: systemContent };

  const suffix: OA_Message[] = recent.slice(from).map((m): OA_Message => {
    if (m.role === "tool") {
      return {
        role: "tool",
        content: toText(m.content), // ✅ string
        tool_call_id: "legacy-tool-call",
      };
    }
    const role = (m.role ?? "user") as "system" | "assistant" | "user";
    return { role, content: toText(m.content) }; // ✅ string
  });

  const prompt: OA_Message[] = [systemMsg, ...suffix];

  let count = countTokens(prompt, model);
  while (count > hardLimit && prompt.length > 1) {
    prompt.splice(1, 1);
    count = countTokens(prompt, model);
  }

  return prompt;
}
