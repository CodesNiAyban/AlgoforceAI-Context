// @/lib/validation/chatCompletion.ts
import { z } from "zod";

/**
 * Schema for one message in the OpenAI ChatCompletion payload:
 *   { role: "system"|"user"|"assistant"|"function"; content: string; name?: string }
 */
export const chatCompletionMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant", "function"]),
  content: z.string(),
  name: z.string().optional(),
});

export type ChatCompletionMessage = z.infer<typeof chatCompletionMessageSchema>;

/**
 * Schema for one function definition (if using OpenAI’s function-calling).
 * Matches OpenAI’s shape for `functions: []`.
 */
const propertySchema = z
  .object({
    type: z.string(),
    description: z.string(),
  })
  .passthrough(); // allow extra JSON-Schema keys (e.g. "enum")

const functionParametersSchema = z.object({
  type: z.literal("object"),
  properties: z.record(propertySchema),
  required: z.array(z.string()).optional(),
});

export const functionDefinitionSchema = z
  .object({
    name: z.string(),
    description: z.string(),
    parameters: functionParametersSchema,
  })
  .passthrough();

export type FunctionDefinition = z.infer<typeof functionDefinitionSchema>;

/**
 * Top-level schema for the ChatCompletion request payload:
 * {
 *   model: string,
 *   messages: ChatCompletionMessage[],
 *   functions?: FunctionDefinition[],
 *   stream?: boolean
 * }
 */
export const chatCompletionRequestSchema = z
  .object({
    model: z.string().nonempty("model cannot be empty"),
    messages: z
      .array(chatCompletionMessageSchema)
      .min(1, "messages must be a non-empty array"),
    stream: z.boolean().optional(),
  })
  .passthrough();

export type ChatCompletionRequest = z.infer<typeof chatCompletionRequestSchema>;
