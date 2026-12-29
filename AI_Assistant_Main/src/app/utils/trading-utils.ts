// src/lib/utils/tradingUtils.ts

import { z } from "zod";
import { RedisClientType } from "redis";
import Binance from "binance-api-node";
import prisma from "@/lib/db/prisma";
import { Account, Pairs } from "@prisma/client";

// —————————————————— ZOD SCHEMAS ——————————————————
export const ManualOpenCloseArgsSchema = z.object({
  operation: z.enum(["open", "close"]),
  account: z.string(),
  pair: z.string(),
  updateTarget: z.enum(["redis", "binance", "both"]).default("both"),
  confirm: z.boolean().optional(),
});

export type ManualOpenCloseArgs = z.infer<typeof ManualOpenCloseArgsSchema>;

export const PairEntrySchema = z.object({
  leverage: z.number(),
  positions: z.number(),
  entry_dt: z.string().nullable().optional(),
  exit_dt: z.string().nullable().optional(),
  pos_size: z.number().optional(),
  qty_0: z.number().optional(),
  qty_1: z.number().optional(),
  entry_type: z.number().optional(),
  entry_price_0: z.number().optional(),
  entry_price_1: z.number().optional(),
  entry_order_0: z.string().optional(),
  entry_order_1: z.string().optional(),
  exit_price_0: z.number().optional(),
  exit_price_1: z.number().optional(),
  exit_order_0: z.string().optional(),
  exit_order_1: z.string().optional(),
});

export type PairEntry = z.infer<typeof PairEntrySchema>;

// —————————————————— REDIS CONNECTION ——————————————————
export async function ensureRedisReady(client: RedisClientType) {
  if (client.listeners("error").length === 0) {
    client.on("error", (err) => {
      console.error("Redis Client Error", err);
      throw new Error(
        "SSH not connected. You must connect it to use the functionalities.",
      );
    });
  }
  if (!client.isOpen) {
    await client.connect();
  }
}

// —————————————————— BINANCE UTILITIES ——————————————————
export interface FuturesExchangeInfo {
  symbols: {
    symbol: string;
    quantityPrecision: number;
  }[];
}

export async function loadQtyPrecision(
  client: ReturnType<typeof Binance>,
  symbols: string[],
): Promise<Record<string, number>> {
  const { symbols: all } =
    (await client.futuresExchangeInfo()) as FuturesExchangeInfo;
  const qPrecision: Record<string, number> = {};
  for (const sym of symbols) {
    const entry = all.find((s) => s.symbol === sym);
    if (entry) qPrecision[sym] = entry.quantityPrecision;
  }
  return qPrecision;
}

// —————————————————— DB PERSIST HELPERS ——————————————————
export async function saveMessagesToConversation(
  convId: string,
  userId: string,
  messages: { role: string; content: string; timestamp?: Date }[],
) {
  await prisma.conversation.upsert({
    where: { id: convId },
    create: {
      id: convId,
      userId,
      messages: {
        create: messages.map((m) => ({
          ...m,
          timestamp: m.timestamp || new Date(),
        })),
      },
    },
    update: {
      messages: {
        create: messages.map((m) => ({
          ...m,
          timestamp: m.timestamp || new Date(),
        })),
      },
    },
  });
}

// —————————————————— ACCOUNT + PAIR RESOLUTION ——————————————————
export async function resolveAccount(name: string): Promise<Account> {
  const acct = await prisma.account.findFirst({
    where: {
      OR: [{ binanceName: name }, { redisName: name }],
    },
  });
  if (!acct) {
    throw new Error(
      `❌ Unknown account "${name}". Check binanceName or redisName.`,
    );
  }
  return acct;
}

export function getBinanceCredentials(account: Account): {
  apiKey: string;
  apiSecret: string;
} {
  const apiKey = process.env[account.keyName];
  const apiSecret = process.env[account.secretName];
  if (!apiKey || !apiSecret) {
    const missing = [
      !apiKey ? account.keyName : null,
      !apiSecret ? account.secretName : null,
    ]
      .filter(Boolean)
      .join(", ");
    throw new Error(
      `❌ Missing env variable(s) for account "${account.binanceName}": ${missing}`,
    );
  }
  return { apiKey, apiSecret };
}

export async function getBinanceClientFor(
  accountName: string,
): Promise<ReturnType<typeof Binance>> {
  const account = await resolveAccount(accountName);
  const { apiKey, apiSecret } = getBinanceCredentials(account);
  return Binance({ apiKey, apiSecret });
}

export async function resolvePair(
  accountName: string,
  identifier: string,
): Promise<Pairs> {
  const acct = await resolveAccount(accountName);

  let pair = await prisma.pairs.findFirst({
    where: {
      accountId: acct.id,
      pairName: identifier,
    },
  });

  if (!pair && identifier.includes("_")) {
    const [s1, s2] = identifier.split("_");

    pair = await prisma.pairs.findFirst({
      where: {
        accountId: acct.id,
        OR: [
          { symbol1: s1, symbol2: s2 },
          { symbol1: s2, symbol2: s1 },
        ],
      },
    });
  }

  if (!pair) {
    throw new Error(
      `❌ No matching pair for "${identifier}" under account "${acct.binanceName}".`,
    );
  }

  return pair;
}
