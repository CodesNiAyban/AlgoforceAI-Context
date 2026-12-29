import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { auth } from "@clerk/nextjs/server";
import { getEmbedding } from "@/lib/openai";
import { dataIndex } from "@/lib/db/pinecone";
import prisma from "@/lib/db/prisma";
import { TrainingType } from "@prisma/client";
import type { ChatCompletionTool } from "openai/resources/chat/completions";

interface ChatHistoryItem {
  role: "user" | "assistant";
  content: string;
}

interface ChatWatchdogRequestBody {
  conversationId?: string;
  message: string;
  history?: ChatHistoryItem[];
}

type TextEvt = { type: "text"; token: string };
type ErrEvt = { type: "error"; message: string };
type ControlEvt = { type: "control"; key: "isChecking"; value: boolean };

const DEFAULT_MODEL = "gpt-4.1";

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
  organization: process.env.OPENAI_ORG_ID!,
  project: process.env.OPENAI_PROJECT_ID,
});

const toolsForChecking: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "start_binance_redis_check_discrepancy",
      description:
        "Start comparing Binance and Redis in case of discrepancy and AI assistant regularly prompt the user",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "stop_binance_redis_check_discrepancy",
      description:
        "Stop comparing Binance and Redis in case of discrepancy and so as the regular prompting to user",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_autofix_conversation",
      description:
        "Create new chat(s) and seed autofix solution when a Positions Mismatch is reported. Account(s) are REQUIRED.",
      parameters: {
        type: "object",
        properties: {
          account: {
            type: "string",
            description:
              "Account name from the mismatch message (e.g., 'janus'); REQUIRED. (Single value only if the model calls this tool.)",
          },
        },
        required: ["account"],
        additionalProperties: false,
      },
    },
  },
];

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function containsMismatch(message: string): boolean {
  return /TRADE?\s+MISMATCH/i.test(message);
}

/** Extract one or more account tokens around the phrase "positions mismatch". */
function extractCandidateAccounts(message: string): string[] {
  // FIX: removed stray trailing 'h' which broke detection
  const rx = /TRADE?\s+MISMATCH/i;
  const m = message.match(rx);
  if (!m || m.index == null) return [];

  const idx = m.index;
  const len = m[0].length;

  // Look ~120 chars before and after the phrase for candidate tokens
  const before = message.slice(Math.max(0, idx - 120), idx);
  const after = message.slice(idx + len, idx + len + 120);

  // Split around common separators
  const sep = /[,\s/&]+/g;

  const tokens: string[] = [];
  const pushTokens = (segment: string): void => {
    segment
      .split(sep)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
      .forEach((t) => tokens.push(t));
  };

  pushTokens(before);
  pushTokens(after);

  // Filter noise words; we'll still validate against the DB afterward
  const STOP = new Set<string>([
    "positions",
    "position",
    "mismatch",
    "and",
    "on",
    "for",
    "the",
    "of",
    "a",
    "an",
    "to",
    "vs",
    "binance",
    "redis",
    "account",
    "accounts",
    "immediate",
    "action",
    "required",
    "notify",
    "supervisors",
    "now",
    "gather",
    "error",
    "details",
    "escalate",
    "via",
    "your",
    "usual",
    "channels",
  ]);

  const uniq = new Set<string>();
  for (const t of tokens) {
    const low = t.toLowerCase();
    if (!STOP.has(low) && /^[a-z0-9_-]+$/i.test(t)) uniq.add(low);
  }
  return Array.from(uniq);
}

/** Map any alias (binance|redis|db) → redisName (lower) for many tokens */
async function resolveRedisLowerManyForUser(
  userId: string,
  candidatesLower: string[],
): Promise<{ resolved: string[]; unknown: string[] }> {
  const rows = await prisma.account.findMany({
    where: { userId },
    select: { redisName: true, binanceName: true, dbName: true },
  });

  const aliasToRedis: Record<string, string> = {};
  for (const r of rows) {
    const redisLower = (r.redisName ?? "").toLowerCase();
    if (!redisLower) continue;
    const aliases = [r.redisName, r.binanceName, r.dbName]
      .filter((x): x is string => !!x)
      .map((x) => x.toLowerCase());
    for (const a of aliases) aliasToRedis[a] = redisLower;
  }

  const resolvedSet = new Set<string>();
  const unknown: string[] = [];

  for (const c of candidatesLower) {
    const mapped = aliasToRedis[c];
    if (mapped) resolvedSet.add(mapped);
    else unknown.push(c);
  }

  return { resolved: Array.from(resolvedSet), unknown };
}

async function listUserAccountsPretty(userId: string): Promise<string> {
  const rows = await prisma.account.findMany({
    where: { userId },
    select: { binanceName: true, redisName: true, dbName: true },
    orderBy: { redisName: "asc" },
  });
  if (rows.length === 0) return "(no accounts found)";
  return rows
    .map(
      (r) =>
        `• redis: ${r.redisName ?? ""} | binance: ${r.binanceName ?? ""} | db: ${r.dbName ?? ""}`,
    )
    .join("\n");
}

/** Create conversation; chat agent will write messages. */
async function createAutofixConversationForUser(
  userId: string,
  titleSuffix: string, // can be "janus" or "janus, algoforce2"
): Promise<{ conversationId: string; model: string }> {
  const conversation = await prisma.conversation.create({
    data: {
      userId,
      title: `autofix on ${titleSuffix}`,
      model: DEFAULT_MODEL,
      updatedAt: new Date(),
    },
  });
  return { conversationId: conversation.id, model: conversation.model };
}

/** Run /api/chat to completion (no streaming); drain the body to ensure writes complete. */
async function runChatAndWait(
  origin: string,
  cookieHeader: string | null,
  conversationId: string,
  model: string,
  message: string,
): Promise<void> {
  const url = `${origin}/api/chat`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
    },
    body: JSON.stringify({ conversationId, model, message }),
  });
  if (!res.ok) throw new Error(`chat api returned ${res.status}`);
  await res.text();
}

export async function POST(req: NextRequest) {
  const encoder = new TextEncoder();
  let controlEvt: ControlEvt | null = null;

  try {
    const body = (await req.json()) as ChatWatchdogRequestBody;
    if (!body.message || !normalizeWhitespace(body.message)) {
      return NextResponse.json({ error: "Empty message" }, { status: 400 });
    }

    const { userId } = await auth();

    // “internet issue” quick branch
    if (body.message.toLowerCase().includes("internet connection issue")) {
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const payload: TextEvt = {
            type: "text",
            token: `Here is how to resolve the internet issues:

1. Search "speedtest" on the internet. If it loads, the connection is just slow or one of our connections is down. If it doesn't load, continue to step 2.
2. Right-click the network icon (taskbar) → "Internet and network settings".
3. Open "Advanced network settings". If Wi-Fi and Ethernet show "Disable", click once (disable), then again (enable) and retry step 1.
4. Check router cables behind the E.D.I.T.H monitors. Ensure both routers are secure.
5. Test GLOBE by disabling Ethernet and using Wi-Fi. If neither Globe nor SkyBiz works, contact Janus or Charm.
6. If one works, swap the white Ethernet cable at the routers behind Janus' table (Globe vs SkyBiz labeled).
7. If all else fails, use WhatsApp or the landline.`,
          };
          controller.enqueue(
            encoder.encode(`data:${JSON.stringify(payload)}\n\n`),
          );
          controller.close();
        },
      });

      return new NextResponse(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    // RAG context
    const allMessages: ChatHistoryItem[] = [
      ...(body.history ?? []),
      { role: "user", content: body.message },
    ];
    const textBlob = allMessages.map((m) => m.content).join("\n");
    const embedding = await getEmbedding(textBlob);
    const vectorRes = await dataIndex.query({ vector: embedding, topK: 20 });
    const relevant = await prisma.training.findMany({
      where: { id: { in: vectorRes.matches.map((x) => x.id) } },
    });
    const ragDocs = relevant.filter((d) => d.type === TrainingType.Instruction);

    let systemPrompt =
      `You are "homer", a realtime watchdog assistant for AlgoForce. ` +
      `Treat reported issues as live; the user may be under pressure. ` +
      `Lead with actionable steps. Be concise by default; expand on request.`;

    if (ragDocs.length > 0) {
      const contextJoined = ragDocs
        .map(
          (d) =>
            `id: ${d.id}\nQuestion: ${d.question}\nAnswer:\n${d.answer ?? ""}`,
        )
        .join("\n\n");
      systemPrompt += `\n\nUse the following context to answer user queries:\n${contextJoined}`;
    }

    // Basic LLM tool pass (optional; single account only)
    const latest = allMessages.at(-1)?.content ?? "";
    const isHeartbeat = latest === "NO DISCREPANCY/ERRORS DETECTED!";
    const isMismatch = containsMismatch(latest);

    let maybeSingleFromLLM: string | null = null;
    if (!isHeartbeat && isMismatch) {
      const toolPass = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          {
            role: "system",
            content:
              "If the message contains 'TRADE MISMATCH', call create_autofix_conversation and PASS the account name. Do not call without the account.",
          },
          { role: "user", content: latest },
        ],
        tools: toolsForChecking,
        tool_choice: "auto",
      });
      const msg = toolPass.choices[0].message;
      const toolCalls = msg.tool_calls ?? [];
      for (const tc of toolCalls) {
        if (tc.type !== "function") continue;
        if (tc.function.name === "start_binance_redis_check_discrepancy") {
          controlEvt = { type: "control", key: "isChecking", value: true };
        } else if (
          tc.function.name === "stop_binance_redis_check_discrepancy"
        ) {
          controlEvt = { type: "control", key: "isChecking", value: false };
        } else if (tc.function.name === "create_autofix_conversation") {
          try {
            const argsParsed: { account?: string } = JSON.parse(
              tc.function.arguments ?? "{}",
            );
            if (argsParsed.account && normalizeWhitespace(argsParsed.account)) {
              maybeSingleFromLLM = normalizeWhitespace(
                argsParsed.account,
              ).toLowerCase();
            }
          } catch {
            /* ignore */
          }
        }
      }
    }

    // Assistant chatter stream for non-mismatch traffic
    const chatStream = await openai.chat.completions.create({
      model: "gpt-4.1-nano-2025-04-14",
      stream: true,
      messages: [
        { role: "system", content: systemPrompt },
        ...(body.history ?? []),
        { role: "user", content: body.message },
      ],
    });

    const origin = new URL(req.url).origin;
    const cookieHeader = req.headers.get("cookie");

    // SSE
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        if (controlEvt) {
          controller.enqueue(
            encoder.encode(`data:${JSON.stringify(controlEvt)}\n\n`),
          );
        }

        if (isMismatch) {
          if (!userId) {
            const payload: TextEvt = {
              type: "text",
              token:
                `sign-in required to open autofix the mismatches.\n` +
                `open: http://localhost:3000/sign-in\n` +
                `then click the current mismatch notif after logging in or creating an account.`,
            };
            controller.enqueue(
              encoder.encode(`data:${JSON.stringify(payload)}\n\n`),
            );
            controller.close();
            return;
          }

          // Parse candidate accounts (multi) + include LLM single, then resolve via DB
          const parsedCandidates = extractCandidateAccounts(latest);
          if (maybeSingleFromLLM) parsedCandidates.push(maybeSingleFromLLM);
          const candidateSet = Array.from(new Set(parsedCandidates));

          if (candidateSet.length === 0) {
            const list = await listUserAccountsPretty(userId);
            const payload: TextEvt = {
              type: "text",
              token:
                `Account names are required in the mismatch alert.\n` +
                `Use: "<account>[, <account2>, ...] trade mismatch" (e.g., "janus, algoforce2 positions mismatch").\n\n` +
                `Your accounts:\n${list}`,
            };
            controller.enqueue(
              encoder.encode(`data:${JSON.stringify(payload)}\n\n`),
            );
            controller.close();
            return;
          }

          const { resolved, unknown } = await resolveRedisLowerManyForUser(
            userId,
            candidateSet,
          );

          if (resolved.length === 0) {
            const list = await listUserAccountsPretty(userId);
            const payload: TextEvt = {
              type: "text",
              token:
                `No valid accounts found in: ${candidateSet.join(", ")}.\n` +
                `Names must match your binance|redis|db names.\n\n` +
                `Your accounts:\n${list}`,
            };
            controller.enqueue(
              encoder.encode(`data:${JSON.stringify(payload)}\n\n`),
            );
            controller.close();
            return;
          }

          // Single conversation + single agent run for ALL accounts
          const allCsv = resolved.join(", ");
          try {
            const { conversationId, model } =
              await createAutofixConversationForUser(userId, allCsv);

            await runChatAndWait(
              origin,
              cookieHeader,
              conversationId,
              model || DEFAULT_MODEL,
              `autofix on ${allCsv}`,
            );

            const confirmQuery = `confirm autofix on accounts ${allCsv}`;
            const link = `http://localhost:3000/chat/${conversationId}?initial=${encodeURIComponent(
              confirmQuery,
            )}&model=${encodeURIComponent(model || DEFAULT_MODEL)}`;

            const parts: string[] = [];
            parts.push(`Opened a autofix chat for: ${resolved.join(", ")}.`);
            if (unknown.length > 0)
              parts.push(`Skipped unknown: ${unknown.join(", ")}.`);
            parts.push(`Link:\n${link}`);
            parts.push(
              `Next: enter the prefilled message to CONFIRM the autofix the discrepancy for all listed accounts. This will just be valid for 2 mins, if ever needed to autofix again, just prompt autofix on the certain accounts.`,
            );

            const payload: TextEvt = {
              type: "text",
              token: parts.join("\n\n"),
            };
            controller.enqueue(
              encoder.encode(`data:${JSON.stringify(payload)}\n\n`),
            );
          } catch (e) {
            const payload: TextEvt = {
              type: "text",
              token: `Failed to create and run autofix chat. Reason: ${(e as Error).message}`,
            };
            controller.enqueue(
              encoder.encode(`data:${JSON.stringify(payload)}\n\n`),
            );
          }

          controller.close();
          return;
        }

        // Non-mismatch: stream the simple watchdog reply
        try {
          interface ChatCompletionChunk {
            choices?: Array<{ delta?: { content?: string } }>;
          }
          for await (const chunk of chatStream as AsyncIterable<ChatCompletionChunk>) {
            const token = chunk.choices?.[0]?.delta?.content;
            if (!token) continue;
            const payload: TextEvt = { type: "text", token };
            controller.enqueue(
              encoder.encode(`data:${JSON.stringify(payload)}\n\n`),
            );
          }
        } catch (err) {
          const errorPayload: ErrEvt = {
            type: "error",
            message: (err as Error).message,
          };
          controller.enqueue(
            encoder.encode(`data:${JSON.stringify(errorPayload)}\n\n`),
          );
        } finally {
          controller.close();
        }
      },
    });

    return new NextResponse(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    console.error("POST /api/watchdog failed:", err);
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
