import { RedisClientType } from "redis";

export type PositionStatus = "OPEN" | "CLOSED";
export interface RedisPosition {
  userId: string;                       // keep it, we still need to know who owns what
  marketType: "spot" | "futures";
  symbol: string;
  positionSide?: "LONG" | "SHORT" | "BOTH";
  quantity: number;
  entryPrice: number;
  openTime: string;                     // ISO
  status: PositionStatus;
  closeTime?: string;
  closingPrice?: number;
  realizedPnL?: number;
}

// 🚀 single, never-changing Redis key
const GLOBAL_POS_KEY = "binance_positions";

// every field must now encode the userId as well so we don’t collide
const fieldFor = (pos: RedisPosition) =>
  `${pos.userId}:${pos.symbol}:${pos.positionSide ?? "BOTH"}:${pos.openTime}`;

export const saveOpenPosition = async (
  redis: RedisClientType,
  pos: RedisPosition,
) => {
  await redis.hSet(GLOBAL_POS_KEY, {
    [fieldFor(pos)]: JSON.stringify(pos),
  });
};

export const saveOpenPair = async (
  redis: RedisClientType,
  account: string, 
  data : string,
) => {
  await redis.set(account, data);
};

export const closePair = async (
  redis: RedisClientType,
  account: string, 
  data : string,
) => {
  await redis.set(account, data);
};


export const closePosition = async (
  redis: RedisClientType,
  field: string,
  closingPrice: number,
) => {
  const raw = await redis.hGet(GLOBAL_POS_KEY, field);
  if (!raw) throw new Error("Position not found in Redis");

  const parsed: RedisPosition = JSON.parse(raw);
  const realizedPnL =
    (closingPrice - parsed.entryPrice) *
    (parsed.positionSide === "SHORT" ? -parsed.quantity : parsed.quantity);

  const updated: RedisPosition = {
    ...parsed,
    closingPrice,
    realizedPnL,
    status: "CLOSED",
    closeTime: new Date().toISOString(),
  };

  await redis.hSet(GLOBAL_POS_KEY, { [field]: JSON.stringify(updated) });
};
