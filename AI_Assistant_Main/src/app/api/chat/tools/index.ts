// src/app/api/chat/index.ts
import type { ChatCompletionTool } from "openai/resources";
import { manualOpenCloseSpec, handleManualOpenClose } from "./manual_oc_fn";
import { binanceOpenCloseSpec, handleBinanceOpenClose } from "./binance-oc-fn";
import { listAccountsSpec, handleListAccounts } from "./account-find-fn";
import { redisOpenCloseSpec, handleRedisOpenClose } from "./redis-oc-fn";
import {
  comparePositionsSpec,
  handleComparePositions,
} from "./compare-positions-fn";
import { redisDashboardSpec, handleRedisDashboard } from "./redis_dashboard_fn";
import { autofixMismatchSpec, handleAutofixMismatch } from "./autofix-fn";
import type { ToolArgsMap } from "../types";

/* ───────────────────────────────── tool specs ──────────────────────────── */

export const toolSpecs: ChatCompletionTool[] = [
  manualOpenCloseSpec,
  binanceOpenCloseSpec,
  comparePositionsSpec,
  redisDashboardSpec,
  autofixMismatchSpec,
  listAccountsSpec,
  redisOpenCloseSpec,
];

/* ───────────────────────────── tool handlers ───────────────────────────── */

/**
 * All handlers now receive ONE `caller` object that already bundles
 * id, userName, email, imageUrl, first/last name, and role.
 * This keeps route.ts clean and avoids param explosion.
 */
export const toolHandlers = {
  manual_open_close: handleManualOpenClose,
  binance_open_close: handleBinanceOpenClose,
  redis_open_close: handleRedisOpenClose,
  compare_positions: handleComparePositions,
  redis_dashboard: handleRedisDashboard,
  autofix_mismatch: handleAutofixMismatch,
  list_available_accounts: handleListAccounts,
} satisfies {
  [K in keyof ToolArgsMap]: (
    caller: {
      id: string;
      userName: string;
      email: string;
      imageUrl: string;
      firstName?: string;
      lastName?: string;
      role: string;
    },
    assistantId: string,
    a: ToolArgsMap[K],
    push?: (line: string) => void,
  ) => Promise<string>;
};

export function isToolName(name: string): name is keyof typeof toolHandlers {
  return name in toolHandlers;
}
