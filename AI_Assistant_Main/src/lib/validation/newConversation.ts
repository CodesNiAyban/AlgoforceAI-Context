// validation/newChat.ts
import { z } from "zod";

/**
 * Body for POST /api/conversations/new
 * - input: the very first user message (optional)
 * - title: a manually supplied title (optional)
 * - selectedModel: if blank/missing → "gpt-4.1"
 */
export const newConversationSchema = z
  .object({
    input: z.string().trim().optional(),
    title: z.string().trim().optional(),
    selectedModel: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : "gpt-4.1")),
  })
  // require at least one of input or title
  .refine(
    (obj) => Boolean(obj.input) || Boolean(obj.title),
    { message: "Either `input` or `title` must be provided" }
  );

export type NewChatBody = z.infer<typeof newConversationSchema>;
