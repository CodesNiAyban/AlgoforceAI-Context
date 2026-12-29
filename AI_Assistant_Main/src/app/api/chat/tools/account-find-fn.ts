/**********************************************************************
 * list-accounts-fn.ts
 * Returns **every** Redis/Binance account on record.
 * Clean signature: (user, assistantId, args, push)
 *********************************************************************/

import type { ChatCompletionTool } from "openai/resources";
import prisma from "@/lib/db/prisma";
import { logWithLevel } from "../utils/tool-utils";

/* ───────── tool spec ───────── */
export const listAccountsSpec: ChatCompletionTool = {
  type: "function",
  function: {
    name: "list_available_accounts",
    description:
      "Return a list of **all** Redis/Binance accounts in the system, including their metadata (binance name, balance, strategy, etc.).",
    parameters: {
      type: "object",
      properties: {},
    },
  },
};

/* ───────── main handler ───────── */
export async function handleListAccounts(
  /* unified user-info object (not used in this tool) */
  _user: {
    id: string;
    userName: string;
    email: string;
    imageUrl: string;
    firstName?: string;
    lastName?: string;
    role: string;
  },
  _assistantMessageId: string,           // not used here
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _args: Record<string, never> = {},     // no parameters
  push?: (line: string) => void,
): Promise<string> {
  const log = (msg: string, lvl: "INFO" | "WARN" | "ERROR" = "INFO") =>
    logWithLevel(`[accounts] ${msg}`, lvl, push);

  log("🔍  Fetching every account in the database …");

  const accounts = await prisma.account.findMany({
    select: {
      redisName: true,
      binanceName: true,
      dbName: true,
      strategy: true,
      balance: true,
      leverage: true,
      createdAt: true,
      updatedAt: true,
      userId: true,
    },
  });

  if (accounts.length === 0) {
    log("⚠️  No accounts found in the database.", "WARN");
    return JSON.stringify({ accounts: [] });
  }

  const summary = accounts.map((a) => ({
    redisName: a.redisName,
    binanceName: a.binanceName,
    dbName: a.dbName,
    strategy: a.strategy,
    balance: a.balance,
    leverage: a.leverage,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    userId: a.userId,
  }));

  log(`✅  Found ${summary.length} account(s).`);
  return JSON.stringify({ accounts: summary });
}
