// utils/prisma-retry.ts
import pRetry, { Options, AbortError, FailedAttemptError } from 'p-retry';
import prisma from '@/lib/db/prisma';
import { Prisma } from '@prisma/client';

/* ---------- type-guard: is it the “socket-reset” Prisma error? --------- */
function isTransientSocketReset(
  err: unknown,
): err is Prisma.PrismaClientKnownRequestError {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === 'P2010' &&
    /10054/.test(err.message)
  );
}

/* ---------- generic helpers ------------------------------------------- */
function withRetry<T>(
  task: () => Promise<T>,
  opts: Options = {},
): Promise<T> {
  return pRetry(task, {
    retries: 3,
    onFailedAttempt: (e: FailedAttemptError) => {
      // `e` wraps the original exception in `e.cause`
      const cause = (e as { cause?: unknown }).cause;
      if (!isTransientSocketReset(cause)) {
        throw new AbortError(e); // abort the loop for non-transient errors
      }
    },
    ...opts,
  });
}

export function safeFindMany(
  args: Prisma.TradingOrderFindManyArgs,
  opts?: Options,
) {
  return withRetry(() => prisma.tradingOrder.findMany(args), opts);
}

export function safeCount(
  args: Prisma.TradingOrderCountArgs,
  opts?: Options,
) {
  return withRetry(() => prisma.tradingOrder.count(args), opts);
}