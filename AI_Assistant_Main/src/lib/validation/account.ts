import { z } from "zod";
import { Strategy } from "@prisma/client";

/* ------------------------------------------------------------------ */
/*  CREATE                                                            */
/* ------------------------------------------------------------------ */
export const createAccountSchema = z.object({
  userId: z.string().min(1).optional(),
  binanceName: z.string().min(1, "binanceName is required"),
  redisName: z.string().min(1, "redisName is required"),
  dbName: z.string().min(1, "dbName is required"),
  strategy: z.nativeEnum(Strategy).default(Strategy.None),
  balance: z.coerce.number().nonnegative().optional().default(0),
  leverage: z.coerce.number().int().min(1).default(1),
});

export type CreateAccountInput = z.infer<typeof createAccountSchema>;

/* ------------------------------------------------------------------ */
/*  UPDATE                                                            */
/* ------------------------------------------------------------------ */

export const updateAccountSchema = createAccountSchema
  .partial()
  .extend({ id: z.string().min(1) });

export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

/* ------------------------------------------------------------------ */
/*  DELETE                                                            */
/* ------------------------------------------------------------------ */

export const deleteAccountsSchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
});

export type DeleteAccountsInput = z.infer<typeof deleteAccountsSchema>;
