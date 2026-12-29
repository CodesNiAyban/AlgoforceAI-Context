// utils/openai-fn.ts
import OpenAI from "openai";
import { toolSpecs } from "../tools";
import type { OA_Message } from "../types";

export const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY! });

/* ---------------------- Pricing ---------------------- */
interface Pricing {
  input: number;
  output: number;
}
const PRICE: Record<string, Pricing> = {
  "gpt-3.5-turbo-0125": { input: 0.0005, output: 0.0015 },
  "gpt-4o-mini": { input: 0.00015, output: 0.0006 },
  "gpt-4o": { input: 0.0025, output: 0.01 },
  "gpt-4": { input: 0.03, output: 0.06 },
  "gpt-4-32k": { input: 0.06, output: 0.12 },
  "gpt-4.1": { input: 0.002, output: 0.008 },
  // Conservative placeholder until official gpt-4.1 pricing is finalized
  "gpt-5": { input: 0.004, output: 0.012 },
};
export function dollarsForChat(
  promptTokens: number,
  completionTokens: number,
  model: keyof typeof PRICE,
) {
  const fallback = PRICE["gpt-4.1"];
  const { input, output } = PRICE[model] ?? fallback;
  return (promptTokens / 1_000) * input + (completionTokens / 1_000) * output;
}

/* ---------------------- Options ---------------------- */
type ChatOpts = {
  strictJson?: boolean;
  toolChoice?: "auto" | "none";
  retryOnEmptyToolCalls?: boolean; // buffered retry if toolCalls look empty/broken
  nonStreamBackoff?: boolean; // non-stream quick retry if streamed tool_calls are incomplete (gpt-4.1 quirk)
};

/* ---------------------- Stream chunk ---------------------- */
export type StreamChunk = {
  text?: string;
  toolCalls?: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[];
  finishReason?: string;
};

/* ---------------------- Internal helpers ---------------------- */
function normalizeToolCalls(
  calls: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[],
) {
  // Trim args; drop empties; ensure invariants
  const normalized = (calls || [])
    .map((c) => ({
      ...c,
      id: c.id?.trim() || "",
      type: "function" as const,
      function: {
        name: c.function?.name?.trim() || "",
        arguments: (c.function?.arguments || "").trim(),
      },
    }))
    // allow synthesizing ids later
    .filter((c) => !!c.function.name);

  // de-dup by id (some models re-emit same id across chunks)
  const seen = new Set<string>();
  const unique: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[] = [];
  let auto = 0;
  for (const c of normalized) {
    const id = c.id || `auto_${auto++}`;
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push({ ...c, id });
  }
  return unique;
}

function hasIncompleteToolCalls(
  calls: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[],
) {
  if (!calls?.length) return true;
  return calls.some((c) => !c.function?.name);
}

/* ---------------------- Main helper ---------------------- */
export async function chatCompletion(
  model: string,
  messages: OA_Message[],
  opts: ChatOpts = {},
  onChunk?: (chunk: StreamChunk) => void,
): Promise<{
  text: string;
  toolCalls: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[];
  finishReason: string | null;
}> {
  const {
    strictJson = false,
    toolChoice = "auto",
    retryOnEmptyToolCalls = false,
    nonStreamBackoff = true,
  } = opts;

  // one pass of streaming
  const runOnce = async () => {
    const stream = await openai.chat.completions.create({
      model,
      messages,
      tools: toolSpecs,
      tool_choice: toolChoice,
      parallel_tool_calls: true,
      stream: true,
      ...(strictJson ? { response_format: { type: "json_object" } } : {}),
    });

    let fullText = "";
    const buckets: Record<
      number,
      OpenAI.Chat.Completions.ChatCompletionMessageToolCall
    > = {};
    let finish: string | null = null;

    for await (const part of stream) {
      const choice = part.choices?.[0];
      const delta = choice?.delta;

      if (delta?.content) {
        fullText += delta.content;
        onChunk?.({ text: delta.content });
      }

      if (delta?.tool_calls) {
        for (const d of delta.tool_calls) {
          const idx = d.index!;
          const existing = buckets[idx] || {
            id: d.id || "",
            type: "function" as const,
            function: { name: "", arguments: "" },
          };
          if (d.id) existing.id = d.id; // only first chunk typically
          if (d.function?.name) existing.function.name = d.function.name;
          if (d.function?.arguments)
            existing.function.arguments += d.function.arguments;
          buckets[idx] = existing;
        }
        onChunk?.({ toolCalls: Object.values(buckets) });
      }

      if (choice?.finish_reason) {
        finish = choice.finish_reason;
        onChunk?.({ finishReason: finish });
      }
    }

    const toolCalls = normalizeToolCalls(Object.values(buckets));
    return { text: fullText, toolCalls, finishReason: finish };
  };

  // First run
  let first = await runOnce();

  // Defensive retry if tool calls look broken/empty
  if (retryOnEmptyToolCalls && hasIncompleteToolCalls(first.toolCalls)) {
    if (nonStreamBackoff) {
      const resp = await openai.chat.completions.create({
        model,
        messages,
        tools: toolSpecs,
        tool_choice: "auto",
        parallel_tool_calls: true,
        stream: false,
      });
      const choice = resp.choices?.[0];
      const tcs = normalizeToolCalls(choice?.message?.tool_calls || []);
      const text = (choice?.message?.content as string) || first.text;
      first = {
        text,
        toolCalls: tcs,
        finishReason: choice?.finish_reason ?? first.finishReason,
      };
    } else {
      first = await chatCompletion(model, messages, {
        ...opts,
        toolChoice: "auto",
        retryOnEmptyToolCalls: false,
      });
    }
  }

  return first;
}

/* --------------------------------------------------------------------------
 * agentRun: single logical loop (stream -> tool exec -> forced summary)
 * Hides extra completions; low-temp finalization; returns final text.
 * -------------------------------------------------------------------------- */
export async function agentRun(
  model: string,
  seedMessages: OA_Message[],
  executeTools: (
    calls: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[],
  ) => Promise<{
    toolMessages: OA_Message[];
    logs?: string[];
  }>,
  onChunk?: (chunk: StreamChunk) => void,
): Promise<{
  text: string;
  allToolCalls: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[];
}> {
  const msgs: OA_Message[] = [...seedMessages];

  // 1) First streamed pass to decide + possibly call tools
  const first = await chatCompletion(
    model,
    msgs,
    { toolChoice: "auto", retryOnEmptyToolCalls: true, nonStreamBackoff: true },
    onChunk,
  );
  if (!first.toolCalls.length) {
    return { text: first.text, allToolCalls: [] };
  }

  // 2) Execute tools and append tool messages
  const { toolMessages } = await executeTools(first.toolCalls);
  msgs.push(
    { role: "assistant", content: null, tool_calls: first.toolCalls },
    ...toolMessages,
  );

  // 3) Forced non-streamed summary (no further tools)
  const final = await openai.chat.completions.create({
    model,
    messages: msgs,
    tools: toolSpecs,
    tool_choice: "none",
    stream: false,
  });
  const out = (final.choices?.[0]?.message?.content as string) || "";
  return { text: out, allToolCalls: first.toolCalls };
}

/* --------------------------------------------------------------------------
 * agentRunStream: fully streamed agent.
 *  - First pass: streamed (discover tool calls; you can stream “thinking”)
 *  - Execute tools: stream <|steps|> and <|json|> blocks from the route
 *  - Final pass: streamed summary (toolChoice:"none") — no further tool calls
 * -------------------------------------------------------------------------- */
export async function agentRunStream(
  model: string,
  seedMessages: OA_Message[],
  executeToolsAndAppend: (
    calls: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[],
  ) => Promise<{ appendedMessages: OA_Message[] }>,
  onFirstPassChunk: (chunk: StreamChunk) => void,
  onFinalSummaryChunk: (textDelta: string) => void,
): Promise<{
  allToolCalls: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[];
}> {
  const msgs: OA_Message[] = [...seedMessages];

  // 1) First streamed pass (tool discovery, partial content allowed)
  const first = await chatCompletion(
    model,
    msgs,
    { toolChoice: "auto", retryOnEmptyToolCalls: true, nonStreamBackoff: true },
    onFirstPassChunk,
  );
  if (!first.toolCalls.length) {
    // Nothing to execute; stream final summary directly from first content
    onFinalSummaryChunk(first.text || "");
    return { allToolCalls: [] };
  }

  // 2) Execute tools, stream logs/JSON externally; append tool messages to msgs
  const { appendedMessages } = await executeToolsAndAppend(first.toolCalls);
  msgs.push(
    { role: "assistant", content: null, tool_calls: first.toolCalls },
    ...appendedMessages,
  );

  // 3) Final streamed summary (no further tools)
  await chatCompletion(
    model,
    msgs,
    { toolChoice: "none" },
    (c) => c.text && onFinalSummaryChunk(c.text),
  );

  return { allToolCalls: first.toolCalls };
}
