// lib/validation/order.ts
import { z } from "zod";
import { Platform } from "@prisma/client"; // ← same enum used in the route

export const getOrdersSchema = z
  .object({
    /* pagination ---------------------------------------------------- */
    take: z
      .string()
      .optional()
      .transform((v) => (v ? parseInt(v, 10) : 10))
      .refine((n) => Number.isInteger(n) && n > 0, {
        message: "take must be a positive integer",
      }),
    skip: z
      .string()
      .optional()
      .transform((v) => (v ? parseInt(v, 10) : 0))
      .refine((n) => Number.isInteger(n) && n >= 0, {
        message: "skip must be a non-negative integer",
      }),

    /* search & filter ---------------------------------------------- */
    q: z.string().optional(),
    platforms: z
      .preprocess(
        (raw) => {
          if (typeof raw === "string") return raw.split(",").filter(Boolean);
          if (Array.isArray(raw)) return raw;
          return [];
        },
        z.array(z.nativeEnum(Platform)),
      )
      .default([]),

    /* sorting ------------------------------------------------------- */
    sort: z
      .enum([
        "messageId",
        "orderId", // NEW
        "createdAt",
        "updatedAt",
        "id",
        "platform",
        "pairName",
      ])
      .default("createdAt"),
    dir: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();
export type GetOrdersSchema = z.infer<typeof getOrdersSchema>;
