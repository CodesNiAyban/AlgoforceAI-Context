// routes/api/chat/route.ts
// ---------------------------------------------------------------------------
//  Fully-streamed agent with automatic tool execution (gpt-4.1 hardened)
//  • FIRST PASS: stream thinking + tool discovery
//  • <|steps|> block: streamed as soon as tool calls appear
//  • <|json|> blocks: one per tool result (success & failure), streamed
//  • <|ai|> block: final human-readable summary, streamed with tool_choice:"none"
//  • plain markdown only if no tool calls
// ---------------------------------------------------------------------------

import { ChatBody, chatBodySchema } from "@/lib/validation/chat";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { isToolName, toolHandlers } from "./tools";
import { saveMessage, updateMessage } from "./utils/db-fn";
import { agentRunStream, StreamChunk } from "./utils/openai-fn";
import { buildSystemPrompt, fetchMatches } from "./utils/rag-fn";
import { ensureFits } from "./utils/token-fn";
import { logWithLevel } from "./utils/tool-utils";

import type { OA_Message } from "@/app/api/chat/types";
import type {
  CallerInfo,
  ToolArgsMap,
  ManualOCArgs,
  BinanceOCArgs,
  RedisOCArgs,
  CompareArgs,
  RedisDashboardArgs,
  AutofixArgs,
} from "@/app/api/chat/types";
import OpenAI from "openai";
import { performance } from "perf_hooks";
import type { TiktokenModel } from "tiktoken";
import prisma from "@/lib/db/prisma";
import type { ClerkClient } from "@clerk/backend";

/* ───────────────────────── config ───────────────────────── */
const TOOL_TIMEOUT_MS = 60_000;
const MAX_PARALLEL_TOOLS = 10;
type ToolName = keyof typeof toolHandlers;
const SEQ_TOOLS: readonly ToolName[] = [
  "manual_open_close",
  "redis_open_close",
] as const;

/* ───────────────────────── types ────────────────────────── */
type ExecResult = {
  call: OpenAI.Chat.Completions.ChatCompletionMessageToolCall;
  success: boolean;
  result?: unknown;
  error?: string;
};

type NormalizedPayloadOk = {
  ok: true;
  tool?: string;
  data: unknown;
  previewId?: string;
  confirm?: boolean;
};
type NormalizedPayloadErr = {
  ok: false;
  tool?: string;
  error?: string;
};
type NormalizedPayload = NormalizedPayloadOk | NormalizedPayloadErr;

/* ───────────────────────── helpers ──────────────────────── */
function safeJSONParse<T>(s: string | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((res, rej) => {
    const id = setTimeout(() => rej(new Error("Tool execution timed out")), ms);
    p.then((v) => {
      clearTimeout(id);
      res(v);
    }).catch((e) => {
      clearTimeout(id);
      rej(e);
    });
  });
}

/** Clerk can be exported as object or function — normalize to a client */
async function getClerk(): Promise<ClerkClient> {
  const maybe = clerkClient as unknown as
    | ClerkClient
    | (() => Promise<ClerkClient>);
  if (typeof maybe === "function")
    return (maybe as () => Promise<ClerkClient>)();
  return maybe as ClerkClient;
}

/** Build the full user object your tools expect; role only from sessionClaims */
async function buildCallerInfo(): Promise<CallerInfo> {
  const sess = await auth();
  if (!sess.userId) throw new Error("Unauthorized");

  const client = await getClerk();
  const cu = await client.users.getUser(sess.userId);

  const role = ((sess.sessionClaims?.role as string | undefined) ?? "user")
    .toLowerCase()
    .trim();

  return {
    id: cu.id ?? "",
    userName: cu.username ?? "",
    email: cu.emailAddresses?.[0]?.emailAddress ?? "",
    imageUrl: cu.imageUrl ?? "",
    firstName: cu.firstName ?? "",
    lastName: cu.lastName ?? "",
    role,
  };
}

/** sequential tool guard */
const isSeq = (n?: string): n is (typeof SEQ_TOOLS)[number] =>
  !!n && (SEQ_TOOLS as readonly string[]).includes(n);

/** now accepts any payload (success OR error) */
function asToolMessage(
  call: OpenAI.Chat.Completions.ChatCompletionMessageToolCall,
  payload: unknown,
): OA_Message {
  return {
    role: "tool",
    tool_call_id: call.id,
    content: typeof payload === "string" ? payload : JSON.stringify(payload),
  };
}

/* simple icon map – extend as you like */
const ICON: Record<string, string> = {
  manual_open_close: "🔄",
  redis_open_close: "📂",
  compare_positions: "🛠️",
  redis_dashboard: "📊",
  autofix_mismatch: "🧩",
  list_available_accounts: "📜",
  binance_open_close: "💱",
};

/* helper to describe a tool call in one line */
function describeCall(
  tc: OpenAI.Chat.Completions.ChatCompletionMessageToolCall,
): string {
  const fn = tc.function?.name ?? "unknown_tool";
  const args = safeJSONParse<Record<string, unknown>>(
    tc.function?.arguments,
    {},
  );
  const interestingKeys = [
    "account",
    "symbol",
    "pair",
    "qty",
    "quantity",
    "amount",
  ] as const;

  const picked = interestingKeys
    .filter(
      (k) => Object.prototype.hasOwnProperty.call(args, k) && args[k] != null,
    )
    .map((k) => `${k}=${String(args[k])}`)
    .join(", ");

  const emoji = ICON[fn] ?? "🛠️";
  return picked ? `${emoji} ${fn} (${picked})` : `${emoji} ${fn}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function pickString(
  obj: Record<string, unknown>,
  key: string,
): string | undefined {
  const v = obj[key];
  return typeof v === "string" ? v : undefined;
}
function pickBoolean(
  obj: Record<string, unknown>,
  key: string,
): boolean | undefined {
  const v = obj[key];
  return typeof v === "boolean" ? v : undefined;
}

/* ───────────────────────── POST handler ─────────────────── */
export async function POST(req: NextRequest) {
  const encoder = new TextEncoder();

  /* 0 ── validate body */
  let body: ChatBody;
  try {
    body = chatBodySchema.parse(await req.json());
  } catch {
    return new Response("❌ Invalid request payload\n", { status: 400 });
  }
  const { conversationId, model, message } = body;

  /* build streaming response */
  const stream = new ReadableStream({
    async start(controller) {
      const send = (txt: string) => controller.enqueue(encoder.encode(txt));

      let logBuf = ""; // what will finally be stored in the DB
      const push = (s: string) => {
        logBuf += s;
        send(s);
      };

      /* assistantId must be shared with finishError */
      let assistantId: string | null = null;

      /*─────────────────────── helpers ───────────────────────*/
      const finishError = async (err: unknown) => {
        const raw = err instanceof Error ? err.message : String(err);

        // dev trace
        push(`<|steps|>\n[ERROR] ${raw}\n<|end|>\n`);

        // user-facing text
        const bonus = raw.includes("PreviewId expired")
          ? "\n\nHint: previews are valid for 2 minutes—please re-run the preview step first."
          : "";
        const friendly =
          `⚠️ Sorry, something went wrong while processing your request:\n\n` +
          `> ${raw}${bonus}\n\n` +
          `No action has been executed. Please try again.`;

        push(`<|ai|>${friendly}<|end|>\n`);
        if (assistantId) await updateMessage(assistantId, logBuf || friendly);
        controller.close();
      };

      try {
        /* 1 ── auth + full Clerk user */
        let user: CallerInfo;
        try {
          user = await buildCallerInfo();
        } catch {
          send("❌ Unauthorized\n");
          return controller.close();
        }

        /* 2 ── conversation ownership */
        const convo = await prisma.conversation.findUnique({
          where: { id: conversationId },
          select: { userId: true },
        });
        if (!convo) {
          send("❌ Conversation not found\n");
          return controller.close();
        }
        if (user.role !== "admin" && convo.userId !== user.id) {
          send("❌ Forbidden\n");
          return controller.close();
        }

        /* 3 ── persist user message & placeholder assistant */
        await saveMessage(conversationId, "user", message);
        assistantId = await saveMessage(conversationId, "assistant", "…");

        /* 4 ── RAG context */
        const matches = await fetchMatches(message);
        const systemPrompt = buildSystemPrompt(matches);
        const safeMsgs = await ensureFits(
          model as TiktokenModel,
          conversationId,
          user.role === "admin" ? undefined : user.id,
          systemPrompt,
          undefined,
          user.role === "admin",
        );

        /* 5 ── Streamed agent: first pass -> execute tools -> streamed summary */
        const messages: OA_Message[] = [...safeMsgs];

        // Tool executors (same logic as your original, just wrapped)
        const execOne = async (
          tc: OpenAI.Chat.Completions.ChatCompletionMessageToolCall,
        ): Promise<ExecResult> => {
          const name = tc.function?.name;
          if (!name || !isToolName(name)) {
            return { call: tc, success: false, error: "invalid tool" };
          }
          try {
            const t0 = performance.now();
            let result: string;

            switch (name) {
              case "manual_open_close": {
                const args = safeJSONParse<ManualOCArgs>(
                  tc.function?.arguments,
                  {} as ManualOCArgs,
                );
                result = await withTimeout(
                  toolHandlers.manual_open_close(
                    user,
                    assistantId!,
                    args,
                    send,
                  ),
                  TOOL_TIMEOUT_MS,
                );
                break;
              }
              case "binance_open_close": {
                const args = safeJSONParse<BinanceOCArgs>(
                  tc.function?.arguments,
                  {} as BinanceOCArgs,
                );
                result = await withTimeout(
                  toolHandlers.binance_open_close(
                    user,
                    assistantId!,
                    args,
                    send,
                  ),
                  TOOL_TIMEOUT_MS,
                );
                break;
              }
              case "redis_open_close": {
                const args = safeJSONParse<RedisOCArgs>(
                  tc.function?.arguments,
                  {} as RedisOCArgs,
                );
                result = await withTimeout(
                  toolHandlers.redis_open_close(user, assistantId!, args, send),
                  TOOL_TIMEOUT_MS,
                );
                break;
              }
              case "compare_positions": {
                const args = safeJSONParse<CompareArgs>(
                  tc.function?.arguments,
                  {} as CompareArgs,
                );
                result = await withTimeout(
                  toolHandlers.compare_positions(
                    user,
                    assistantId!,
                    args,
                    send,
                  ),
                  TOOL_TIMEOUT_MS,
                );
                break;
              }
              case "redis_dashboard": {
                const args = safeJSONParse<RedisDashboardArgs>(
                  tc.function?.arguments,
                  {} as RedisDashboardArgs,
                );
                result = await withTimeout(
                  toolHandlers.redis_dashboard(user, assistantId!, args, send),
                  TOOL_TIMEOUT_MS,
                );
                break;
              }
              case "autofix_mismatch": {
                const args = safeJSONParse<AutofixArgs>(
                  tc.function?.arguments,
                  {} as AutofixArgs,
                );
                result = await withTimeout(
                  toolHandlers.autofix_mismatch(user, assistantId!, args, send),
                  TOOL_TIMEOUT_MS,
                );
                break;
              }
              case "list_available_accounts": {
                const args = safeJSONParse<
                  ToolArgsMap["list_available_accounts"]
                >(
                  tc.function?.arguments,
                  {} as ToolArgsMap["list_available_accounts"],
                );
                result = await withTimeout(
                  toolHandlers.list_available_accounts(
                    user,
                    assistantId!,
                    args,
                    send,
                  ),
                  TOOL_TIMEOUT_MS,
                );
                break;
              }
              default:
                return {
                  call: tc,
                  success: false,
                  error: `unknown tool: ${name}`,
                };
            }

            const sec = ((performance.now() - t0) / 1000).toFixed(2);
            logWithLevel(`✅ ${name} finished (${sec}s)`, "INFO", push);
            return { call: tc, success: true, result };
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            logWithLevel(`❌ ${name} → ${msg}`, "ERROR", push);
            return { call: tc, success: false, error: msg };
          }
        };

        // FIRST PASS tracking for accurate steps logging
        let streamedAnySteps = false;
        let stepsOpen = false;
        let lastEmittedToolCount = 0;

        const onFirstChunk = (c: StreamChunk) => {
          // Ensure the steps block is opened once when the first tool call appears
          if (c.toolCalls && c.toolCalls.length) {
            if (!stepsOpen) {
              stepsOpen = true;
              streamedAnySteps = true;
              push("<|steps|>\n");
              // Avoid premature/incorrect counts; we’ll summarize at the end.
              logWithLevel("🤖 AI decided to run function(s):", "INFO", push);
            }

            // Append only the new tool calls since the last emission
            for (let i = lastEmittedToolCount; i < c.toolCalls.length; i++) {
              const tc = c.toolCalls[i];
              logWithLevel(`${i + 1}: ${describeCall(tc)}`, "INFO", push);
            }
            lastEmittedToolCount = c.toolCalls.length;
          }

          // When the first pass finishes, print the accurate total
          if (
            stepsOpen &&
            (c.finishReason === "tool_calls" || c.finishReason === "stop")
          ) {
            logWithLevel(
              `Total: ${lastEmittedToolCount} function(s).`,
              "INFO",
              push,
            );
          }
        };

        // Execute tools with original scheduling and emit <|json|> blocks
        await agentRunStream(
          model,
          messages,
          async (calls) => {
            const execs: Promise<ExecResult>[] = [];
            const done: ExecResult[] = [];
            const flush = async () => {
              if (execs.length)
                done.push(...(await Promise.all(execs.splice(0))));
            };

            for (const tc of calls) {
              if (isSeq(tc.function?.name)) {
                await flush();
                done.push(await execOne(tc));
              } else {
                execs.push(execOne(tc));
                if (execs.length >= MAX_PARALLEL_TOOLS) await flush();
              }
            }
            await flush();

            const bad = done.filter((d) => !d.success);
            if (bad.length) {
              bad.forEach((d, i) => push(`[ERROR] ${i + 1}. ${d.error}\n`));
            }

            // close the SINGLE steps block
            if (streamedAnySteps) push("<|end|>\n");

            // one <|json|> per tool outcome
            const normalizedPayloads: NormalizedPayload[] = [];

            for (const d of done) {
              const content: unknown = d.success
                ? typeof d.result === "string"
                  ? safeJSONParse<unknown>(d.result, d.result)
                  : d.result
                : {
                    success: false,
                    error: d.error,
                    tool: d.call.function?.name,
                  };

              // stream JSON block
              push(
                "<|json|>\n" + JSON.stringify(content, null, 2) + "\n<|end|>\n",
              );

              // normalize for tool_status + grounding
              if (d.success) {
                let parsed: unknown;
                try {
                  parsed =
                    typeof d.result === "string"
                      ? JSON.parse(d.result)
                      : d.result;
                } catch {
                  parsed = d.result;
                }

                let previewId: string | undefined;
                let confirm: boolean | undefined;
                if (isObject(parsed)) {
                  previewId = pickString(parsed, "previewId");
                  confirm = pickBoolean(parsed, "confirm");
                }

                const okPayload: NormalizedPayloadOk = {
                  ok: true,
                  tool: d.call.function?.name,
                  data: parsed,
                  ...(previewId ? { previewId } : {}),
                  ...(typeof confirm !== "undefined" ? { confirm } : {}),
                };
                normalizedPayloads.push(okPayload);
              } else {
                normalizedPayloads.push({
                  ok: false,
                  tool: d.call.function?.name,
                  error: d.error,
                });
              }
            }

            // Classify
            const previews = normalizedPayloads.filter(
              (p): p is NormalizedPayloadOk =>
                p.ok === true &&
                (typeof p.previewId === "string" || p.confirm === false),
            );
            // IMPORTANT: consider ANY tool success an execution (not only confirm=true)
            const successCount = normalizedPayloads.filter(
              (p): p is NormalizedPayloadOk => p.ok === true,
            ).length;
            const failures = normalizedPayloads.filter(
              (p): p is NormalizedPayloadErr => p.ok === false,
            );

            // Grounding message the model MUST trust
            const overall =
              successCount > 0
                ? "executed"
                : failures.length > 0
                  ? "failed"
                  : previews.length > 0
                    ? "preview"
                    : "noop";

            const toolStatus: OA_Message = {
              role: "system",
              name: "tool_status",
              content: JSON.stringify({
                overall,
                ranTools: calls.map((c) => c.function?.name),
                previews: previews.map((p) => ({
                  previewId: p.previewId ?? null,
                  confirm: p.confirm ?? false,
                })),
                executedCount: successCount,
                failureCount: failures.length,
                evidence: {
                  assistantToolCallCount: calls.length,
                  toolMessageCount: done.length,
                },
              }),
            };

            return {
              appendedMessages: [
                ...done.map((d) =>
                  asToolMessage(
                    d.call,
                    d.success ? d.result! : { success: false, error: d.error },
                  ),
                ),
                toolStatus, // explicit grounding for the final summary
              ],
            };
          },
          onFirstChunk,
          // FINAL SUMMARY STREAM: stream the <|ai|> text tokens as they arrive
          (delta) => {
            // open once
            if (!logBuf.endsWith("<|ai|>") && !logBuf.includes("<|ai|>"))
              push("<|ai|>");
            push(delta);
          },
        );

        // Close final <|ai|> once the streamed summary ends
        push("\n<|end|>\n");

        // Persist the full streamed output
        if (assistantId) await updateMessage(assistantId, logBuf);
        controller.close();
      } catch (err) {
        await finishError(err);
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Transfer-Encoding": "chunked",
      "Cache-Control": "no-cache",
    },
  });
}
