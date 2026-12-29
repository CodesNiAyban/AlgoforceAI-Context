// lib/validation/training.ts
import { z } from "zod";
import { TrainingType } from "@prisma/client";

export const createTrainingSchema = z.object({
  question: z.string().min(1, { message: "Topic is required" }),
  answer: z.string().optional(),
  type: z.nativeEnum(TrainingType),
});
export type CreateTrainingSchema = z.infer<typeof createTrainingSchema>;

export const updateTrainingSchema = createTrainingSchema.extend({
  id: z.string().min(1),
});

export const deleteTrainingSchema = z.object({
  id: z.string().min(1),
});

export const deleteTrainingsSchema = z.object({
  ids: z
    .array(z.string().min(1), {
      invalid_type_error: "IDs must be an array of strings",
    })
    .min(1, { message: "You must specify at least one ID to delete" }),
});
export type DeleteTrainingsSchema = z.infer<typeof deleteTrainingsSchema>;

// GET query-param validation
export const getTrainingsSchema = z
  .object({
    take: z
      .string()
      .optional()
      .transform((val) => (val ? parseInt(val, 10) : 10))
      .refine((n) => Number.isInteger(n) && n >= 0, {
        message: "take must be a non-negative integer",
      }),
    skip: z
      .string()
      .optional()
      .transform((val) => (val ? parseInt(val, 10) : 0))
      .refine((n) => Number.isInteger(n) && n >= 0, {
        message: "skip must be a non-negative integer",
      }),
    q: z.string().optional(),
    types: z
      .preprocess(
        (raw) => {
          if (typeof raw === "string") return raw.split(",").filter(Boolean);
          if (Array.isArray(raw)) return raw;
          return [];
        },
        z.array(z.nativeEnum(TrainingType)),
      )
      .default([]),
    sort: z
      .enum([
        "id",
        "type",
        "question",
        "answer",
        "userId",
        "createdAt",
        "updatedAt",
      ])
      .default("createdAt"),
    dir: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();
export type GetTrainingsSchema = z.infer<typeof getTrainingsSchema>;
