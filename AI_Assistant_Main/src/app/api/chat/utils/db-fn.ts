/* ────────────────────────────────────────────────────────────────────────── *
 *  Prisma helper utilities
 *  – Robust against transient connection resets (10054)
 *  – saveMessage / updateMessage for chat
 *  – saveTradingOrder  (stores netPnl: "0.15 USDT (1.45 %)")
 * ────────────────────────────────────────────────────────────────────────── */

import prisma from "@/lib/db/prisma";
import pRetry, { AbortError } from "p-retry";
import {
  OrderMode,
  OrderStatus,
  Platform,
  Strategy,
  Prisma,
} from "@prisma/client";
import { InputJsonValue } from "@prisma/client/runtime/library";

/* ─────────────────── Handle “connection reset” transient errors ─────────── */
function isTransientError(
  err: unknown,
): err is Prisma.PrismaClientKnownRequestError {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2010" && // “the database connection was closed”
    /10054/.test(err.message) // your specific socket error marker
  );
}

/* ─────────────────────────── 1. Chat-message helpers ─────────────────────── */

/**
 * Persists a chat message and then bumps the parent conversation’s updatedAt.
 * Two separate queries (no explicit transaction) – avoids the interactive-TX
 * timeout that caused crashes in prod.
 */

async function createMessageWithRetry(
  role: string,
  content: string,
  conversationId: string,
) {
  return pRetry(
    // This is the function we’ll retry
    async () => {
      return prisma.$transaction(async (tx) => {
        // 1) create the message
        const msg = await tx.message.create({
          data: { role, content, conversationId },
        });
        // 2) bump the timestamp
        await tx.conversation.update({
          where: { id: conversationId },
          data: { updatedAt: new Date() },
        });
        return msg;
      });
    },
    {
      retries: 2,
      // If we hit a non-transient, bail out immediately:
      onFailedAttempt(err) {
        if (!isTransientError(err)) {
          throw new AbortError(err);
        }
        // otherwise, allow up to 2 more tries
        console.warn(`Transient error, retrying (${err.code}): ${err.message}`);
      },
    },
  );
}

export async function saveMessage(
  conversationId: string,
  role: "user" | "assistant",
  content: string,
): Promise<string> {
  const created = await createMessageWithRetry(role, content, conversationId);
  return created.id;
}

export async function updateMessage(
  messageId: string,
  content: string,
): Promise<void> {
  await prisma.message.update({ where: { id: messageId }, data: { content } });
}

/* ───────────────────────── 2. Trading-order writer ──────────────────────── */

export interface SaveTradingOrderArgs {
  /* ——— identifiers ——— */
  accountId: string;
  accountName: string;

  /* ——— enums ——— */
  platform: Platform;
  strategy: Strategy;
  mode: OrderMode;
  status: OrderStatus;

  /* ——— payload ——— */
  symbols: string[];
  messageId: string;
  orderId: string;

  /* ——— optional, pretty helpers ——— */
  pairName?: string;              // default: symbols.join("_")
  posSummary?: string;            // human-readable position summary
  netPnl?: string;                // “0.14 USDT (1.7 %)”
  meta?: InputJsonValue | null;   // any extra JSON

  /* ——— ✨ new, caller-aware columns ——— */
  userId: string
  userName?: string | null;
  userEmail?: string | null;
  imageUrl?: string | null;
}

export async function saveTradingOrder({
  accountId,
  accountName,
  platform,
  strategy,
  symbols,
  mode,
  status,
  messageId,
  orderId,
  pairName = symbols.join("_"),
  posSummary,
  netPnl,
  meta = {},
  userId,
  userName = null,
  userEmail = null,
  imageUrl = null,
}: SaveTradingOrderArgs): Promise<void> {
  if (symbols.length === 0) {
    throw new Error("saveTradingOrder → 'symbols' array cannot be empty");
  }

  await prisma.tradingOrder.create({
    data: {
      /* core */
      accountId,
      accountName,
      platform,
      strategy,
      symbols,
      mode,
      status,
      messageId,
      orderId,

      /* pretty helpers */
      pairName,
      posSummary,
      netPnl,
      meta,

      /* caller-aware */
      userId,
      userName,
      userEmail,
      imageUrl,
    },
  });
}