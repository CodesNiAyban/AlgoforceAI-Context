// lib/binance/clientFactory.ts

import Binance from "binance-api-node";
import prisma from "@/lib/db/prisma";
import { Account, Pairs } from "@prisma/client";

/**
 * Resolve account by binanceName or redisName.
 */
async function resolveAccount(name: string): Promise<Account> {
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

/**
 * Return API key/secret pair from environment variables.
 */
function getBinanceCredentials(account: Account): {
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

/**
 * Get an authenticated Binance client for this account.
 */
export async function getBinanceClientFor(
  accountName: string,
): Promise<ReturnType<typeof Binance>> {
  const account = await resolveAccount(accountName);
  const { apiKey, apiSecret } = getBinanceCredentials(account);
  return Binance({ apiKey, apiSecret });
}

/**
 * Get a pair by flexible name logic.
 * Supports:
 *   - Charm:     "pair_43" → pairName
 *   - Janus:     "BTCUSDT_ETHUSDT" → symbol1 + symbol2
 */
export async function resolvePair(
  accountName: string,
  identifier: string,
): Promise<Pairs> {
  const acct = await resolveAccount(accountName);

  // Try direct match on pairName
  let pair = await prisma.pairs.findFirst({
    where: {
      accountId: acct.id,
      pairName: identifier,
    },
  });

  // If not found, try split symbol format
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
