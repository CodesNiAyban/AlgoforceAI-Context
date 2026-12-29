import { PrismaClient } from "@prisma/client";
import { futuresBalanceUsd, pairsFromRedis } from "./redis";
import type { Account, Pairs } from "@prisma/client";

/* ------------------------------------------------------------------ */
/*  syncPairs – replace all pairs in Mongo with those from Redis       */
/* ------------------------------------------------------------------ */
export async function syncPairs(
  prisma: PrismaClient,
  accountId: string,
  redisName: string,
): Promise<number> {
  const pairs = await pairsFromRedis(redisName); // handles every format
  await prisma.pairs.deleteMany({ where: { accountId } });

  if (pairs.length) {
    await prisma.pairs.createMany({
      data: pairs.map((p) => ({ accountId, ...p })), // symbol1, symbol2, pairName
    });
  }
  return pairs.length;
}

/* ------------------------------------------------------------------ */
/*  syncAccount – update BOTH pairs and balance in one shot           */
/* ------------------------------------------------------------------ */
export async function syncAccount(
  prisma: PrismaClient,
  accountId: string,
  redisName: string,
  binanceName: string,
): Promise<{ pairs: number; balance: number | null }> {
  /* 1. Pairs from Redis */
  const pairsSynced = await syncPairs(prisma, accountId, redisName);

  /* 2. Balance from local balance.json (via futuresBalanceUsd helper) */
  const balance =
    (await futuresBalanceUsd(redisName)) ?? // most common location
    (await futuresBalanceUsd(binanceName)); // fall-back

  if (balance !== null) {
    await prisma.account.update({
      where: { id: accountId },
      data: { balance },
    });
  }

  return { pairs: pairsSynced, balance };
}

/* ------------------------------------------------------------------ */
/*  syncAll – iterate across accounts (optionally a single user)      */
/* ------------------------------------------------------------------ */
export async function syncAll(
  prisma: PrismaClient,
  userId?: string,
): Promise<{ accounts: number; pairs: number; balances: number }> {
  const accounts = await prisma.account.findMany({
    where: userId ? { userId } : undefined,
  });

  let totalPairs = 0;
  let balancesSynced = 0;

  for (const acc of accounts) {
    const { pairs, balance } = await syncAccount(
      prisma,
      acc.id,
      acc.redisName,
      acc.binanceName,
    );
    totalPairs += pairs;
    if (balance !== null) balancesSynced += 1;
  }

  return {
    accounts: accounts.length,
    pairs: totalPairs,
    balances: balancesSynced,
  };
}

/* ------------------------------------------------------------------ */
/*  Helpers for API/Front-end rows                                    */
/* ------------------------------------------------------------------ */
export interface AccountRow extends Account {
  pairs: Pairs[];
  hasKey: boolean;
  hasSecret: boolean;
  /** what the front-end calls “Balance” */
  effectiveBalance: number | null;
}

/** Convert a raw Prisma row into an AccountRow. */
export const toRow = (a: Account & { pairs: Pairs[] }): AccountRow => {
  // Always derive env-var names – even if DB columns are out of date
  const keyName = `${a.redisName}_key`;
  const secretName = `${a.redisName}_secret`;

  return {
    ...a,
    effectiveBalance: a.balance ?? null,
    hasKey: Boolean(process.env[keyName]?.trim()),
    hasSecret: Boolean(process.env[secretName]?.trim()),
    pairs: a.pairs,
  };
};
