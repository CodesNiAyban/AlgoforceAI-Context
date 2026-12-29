/* ------------------------------------------------------------------ */
/*                          Core Literal Types                         */
/* ------------------------------------------------------------------ */

import OpenAI from "openai";

export type CloseReason = "TP" | "SL" | "z-score";
export type OCMode = "OPEN" | "REDUCE" | "CLOSE";
export type Side = "LONG" | "SHORT";

export type OA_Message =
  | {
      role: "system";
      content: string;
      name?: string;
    }
  | {
      role: "user";
      content: string;
    }
  | {
      role: "assistant";
      content: string | null;
      tool_calls?: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[];
    }
  | {
      role: "tool";
      tool_call_id: string;
      content: string; // JSON string or plain text result from the tool
    };


/* ------------------------------------------------------------------ */
/*                       Binance API Response Types                    */
/* ------------------------------------------------------------------ */

export interface FuturesExchangeInfo {
  symbols: {
    symbol: string;
    quantityPrecision: number;
    filters: Array<
      | { filterType: "PRICE_FILTER"; maxPrice: string; minPrice: string; tickSize: string }
      | { filterType: "LOT_SIZE"; maxQty: string; minQty: string; stepSize: string }
      | { filterType: "MARKET_LOT_SIZE"; maxQty: string; minQty: string; stepSize: string }
      | { filterType: "MIN_NOTIONAL"; notional: string }
      | { filterType: "PERCENT_PRICE"; multiplierUp: string; multiplierDown: string; multiplierDecimal: string }
      | { filterType: "MAX_NUM_ORDERS"; limit: number }
      | { filterType: "MAX_NUM_ALGO_ORDERS"; limit: number }
    >;
  }[];
}

export interface FuturesLeverageResult {
  leverage: number;
  maxNotionalValue: number;
  symbol: string;
}

export interface FuturesOrderResult {
  orderId: number;
}

export interface FuturesPositionInfo {
  positionAmt: string;
  positionSide: "LONG" | "SHORT" | "BOTH";
  symbol: string;
}

export interface FuturesPriceEntry {
  price: number;
  symbol: string;
}

export interface BinanceMinimal {
  futuresExchangeInfo(): Promise<FuturesExchangeInfo>;
  futuresLeverage(args: { symbol: string; leverage: number }): Promise<FuturesLeverageResult>;
  futuresOrder(args: {
    symbol: string;
    side: "BUY" | "SELL";
    type: "MARKET" | "LIMIT";
    quantity: string;
    positionSide: "LONG" | "SHORT" | "BOTH";
    price?: string;
    timeInForce?: "GTC";
  }): Promise<FuturesOrderResult>;
  futuresPositionRisk(args: { symbol: string }): Promise<FuturesPositionInfo[]>;
  futuresPrices(): Promise<Record<string, string>>;
}

/* ------------------------------------------------------------------ */
/*                          Redis Entry Types                          */
/* ------------------------------------------------------------------ */

export interface PairEntry {
  [k: string]: string | number | null | undefined;

  entry_dt: string | null;
  entry_order_0: string | null;
  entry_order_1: string | null;
  entry_price_0: number;
  entry_price_1: number;
  entry_type: number;
  exit_dt: string | null;
  exit_order_0: string | number;
  exit_order_1: string | number;
  exit_price_0: number;
  exit_price_1: number;
  leverage: number;
  pair: string;
  pos_size: number;
  positions: number; // 0=flat, 1=open, 2=closed(TP/SL)
  qty_0: number;
  qty_1: number;
  tp_counter: number;
}

export type RedisDbEntry = PairEntry;

export interface RawBalance {
  avail_balance: number;
  balance: number;
  earn_balance: number;
  spot_balance: number;
}

export interface RawPrmEntry {
  entry_zscore: number;
  exit_zscore: number;
  sl: number;
  tp: number;
}

export interface RawZpnlEntry {
  pnl: number;
  z_score: number;
}

/* Live Redis key structure (e.g. _live) */
export interface LiveColumns {
  positionAmt: Record<string, string>;
  symbol: Record<string, string>;
  unrealizedProfit: Record<string, string>;
}

export interface LiveEntry {
  positionAmt: string;
  symbol: string;
  unrealizedProfit: string;
}

/* ------------------------------------------------------------------ */
/*                           Dashboard Payload                         */
/* ------------------------------------------------------------------ */

export interface RowData {
  TP?: number;
  SL?: number;
  dollar_pnl?: number;
  entry_zscore?: number;
  exit_zscore?: number;
  leverage?: number;
  pair: string;
  pair_name?: string;
  pos_size?: number;
  positions: string;
  quantity_P1?: number;
  quantity_P2?: number;
  symbol1?: string;
  symbol2?: string;
  zscore?: number;
}

export interface LabelData {
  avail_balance?: number;
  baseline_balance?: number;
  balance_used?: number;
  earn_balance?: number;
  leverage?: number;
  margin_balance?: number;
  overall_balance?: number;
  return_percent?: number;
  spot_balance?: number;
  unrealized_pnl?: number;
  warn?: string[];
}

export interface RedisDashboardResponse {
  account: string;
  label_data?: LabelData | string;
  row_data?: RowData[] | string;
}

/* ------------------------------------------------------------------ */
/*                           Tool Argument Types                       */
/* ------------------------------------------------------------------ */

export interface CallerInfo {
  email: string;
  firstName?: string;
  id: string;
  imageUrl: string;
  lastName?: string;
  role: string;
  userName: string;
}

/* ---------- manual_open_close ------------------------------------ */

export interface ManualOCArgs {
  account: string;
  pair: string;
  mode: OCMode;

  closingCondition?: CloseReason;
  confirm?: boolean;
  previewId?: string;

  // Partial close (percentage only)
  reducePct?: number | string;          // accepts: "30", "30%", "0.30%", "30 percent"
  reducePctIsPercent?: boolean;         // set true if caller already tagged it as percent
}

export interface ManualOCResponse {
  success: boolean;
  account: string;
  mode: OCMode;
  pair: string;
  leverage: string;
  price: number;
  pnl: string;
  changeSymbol1: string;
  changeSymbol2: string;

  closingCondition?: CloseReason;
  confirm?: boolean;
  previewId?: string;
  executedQty?: number;
  orders?: Record<string, number>;
  summary?: string;
  error?: string;

  newPairQty?: Record<string, number>;

  calculation?: {
    percent?: number; 
    current?: Record<string, number>;
    qtyPercentageToBeReduced?: Record<string, number>;
    withPrecisionApplied?: Record<string, number>;
    newPairQty?: Record<string, number>;
    constraints?: Array<{
      symbol: string;
      reason: "STEP_OR_MIN_QTY" | "MIN_NOTIONAL" | "SKIPPED_SMALL" | "AUTO_BUMPED";
      detail: string;
    }>;
  };
}

/* ---------- redis_open_close ------------------------------------- */

export interface RedisOCArgs {
  account: string;
  orderId0?: number;
  orderId1?: number;
  closingCondition?: CloseReason;
  confirm?: boolean;
  mode: OCMode;
  pair: string;
  previewId?: string;
}

export interface RedisOCResponse {
  account: string;
  closingCondition?: CloseReason;
  confirm: boolean;
  error?: string;
  mode: OCMode;
  pair: string;
  previewId?: string;
  success: boolean;
  summary?: string;
}

/* ---------- binance_open_close ----------------------------------- */

export interface BinanceOCArgs {
  account: string;
  confirm?: boolean;
  leverage?: number;
  operation: "open" | "close";
  orderType?: "MARKET" | "LIMIT";
  positionSide: Side;
  previewId?: string;
  price?: number;
  qty: number;
  symbol: string;
}

export interface BinanceOCResponse {
  account: string;
  confirm?: boolean;
  error?: string;
  executedQty?: number;
  leverage: string;
  operation: "open" | "close";
  orderId?: number;
  pnl: string;
  previewId?: string;
  price: number;
  success: boolean;
  summary?: string;
  symbolQty: string;
}

/* ---------- compare_positions ------------------------------------ */

export interface CompareArgs {
  account: string;
  pair?: string;
}

export interface DetailedLeg {
  pair: string;
  qty: number;
}

export interface SimilarInfo {
  pairs: DetailedLeg[];
  totalQty: number;
}

export interface PairLegComparison {
  binance: string | null;
  diff: string;
  lev: number;
  qty: number;
  redis: string;
  side: Side;
  symbol: string;
}

export interface CompareResponse {
  account: string;
  comparison: Record<
    string,
    {
      legs: PairLegComparison[];
      similar?: {
        pairs: { pair: string; qty: number }[];
        totalQty: number;
      };
    }
  >;
  discrepancies: string[] | string;
}

/* ---------- autofix_mismatch ------------------------------------- */

export interface FixPlanEntry {
  account: string;
  fixes: BinanceOCArgs[];
}

export interface AutofixArgs {
  accounts?: string[]; // mutually exclusive with `all`
  all?: boolean;       // mutually exclusive with `accounts`
  previewId?: string;
  confirm: boolean;
}

export interface AutofixResponse {
  confirm?: boolean;
  error?: string;
  needsConfirmation?: boolean;
  plan?: FixPlanEntry[];
  previewId?: string;
  success: boolean;
  summary?: string;
}

/* ---------- redis_dashboard -------------------------------------- */

export const DATATYPES_KEYS = [
  "qty_0",
  "qty_1",
  "pos_size",
  "leverage",
  "z_score",
  "entry_zscore",
  "exit_zscore",
  "tp",
  "sl",
  "dollar_pnl",
] as const;

export const BALANCE_KEYS = [
  "unrealized_pnl",
  "margin_balance",
  "overall_balance",
  "balance_used",
  "return_percent",
  "avail_balance",
  "earn_balance",
  "spot_balance",
] as const;

export const META_KEYS = ["all_data_types", "all_balance"] as const;

export type RedisDashboardDataTypes =
  | (typeof DATATYPES_KEYS)[number]
  | (typeof BALANCE_KEYS)[number]
  | (typeof META_KEYS)[number];

export interface RedisDashboardArgs {
  account: string;
  data_types: RedisDashboardDataTypes[];
  symbol_names?: string[];
}

/* ------------------------------------------------------------------ */
/*                            Tool Registry                            */
/* ------------------------------------------------------------------ */

export interface ToolArgsMap {
  autofix_mismatch: AutofixArgs;
  binance_open_close: BinanceOCArgs;
  compare_positions: CompareArgs;
  list_available_accounts: Record<string, never>;
  manual_open_close: ManualOCArgs;
  redis_dashboard: RedisDashboardArgs;
  redis_open_close: RedisOCArgs;
}

export type ToolResult =
  | AutofixResponse
  | BinanceOCResponse
  | CompareResponse
  | ManualOCResponse
  | RedisDashboardResponse
  | RedisOCResponse
  | string;
