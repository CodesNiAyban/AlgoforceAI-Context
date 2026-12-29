// validation/chat.ts
import { z } from "zod";

/* ──────────────────────────────────────────────────────────────────────────
 * uiMessagePartSchema
 * ────────────────────────────────────────────────────────────────────────── */
/**
 * One atomic piece of a UI message.  Exactly **one** of
 *  • text          (plain string)
 *  • image_url     ({ url })
 *  • file          ({ name, url })
 * must be present.
 */
export const uiMessagePartSchema = z
  .object({
    type: z.enum(["text", "image_url", "file"]),
    text: z.string().optional(),
    image_url: z.object({ url: z.string().url() }).optional(),
    file: z
      .object({
        name: z.string(),
        url: z.string().url(),
      })
      .optional(),
  })
  .refine(
    (obj) =>
      (obj.text ? 1 : 0) + (obj.image_url ? 1 : 0) + (obj.file ? 1 : 0) === 1,
    {
      message:
        "A part must contain exactly one of `text`, `image_url`, or `file`.",
    },
  );

/* ──────────────────────────────────────────────────────────────────────────
 * chatBodySchema
 * ────────────────────────────────────────────────────────────────────────── */
/**
 * Payload for POST /api/chat
 * conversationId : required non-empty string
 * model          : required non-empty string
 * messages       : non-empty uiMessage[]
 */
export const chatBodySchema = z.object({
  conversationId: z.string().nonempty("conversationId is required"),
  model: z.string().nonempty("model is required"),
  message: z.string().min(1, "messages have content"),
});

export const touchSchema = z.object({
  id: z.string().nonempty("id is required"),
});


/* ──────────────────────────────────────────────────────────────────────────
 * Type exports
 * ────────────────────────────────────────────────────────────────────────── */
export type UIMessagePart = z.infer<typeof uiMessagePartSchema>;
export type ChatBody = z.infer<typeof chatBodySchema>;
