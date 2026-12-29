/* utils/openaiStream.ts
   ------------------------------------------------------------------
   Tiny helper for OpenAI’s “stream: true” endpoints (chat, function,
   transcription, whatever returns text/event-stream). 100 LoC, no deps.
   ------------------------------------------------------------------ */
type ChatRole = "system" | "user" | "assistant" | "tool";
export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface StreamOpts {
  model?: string; // default: gpt-4o-mini
  apiKey?: string; // uses OPENAI_API_KEY env or arg
  extraHeaders?: Record<string, string>;
  baseURL?: string; // override for Azure etc.
  signal?: AbortSignal | null;
}

/** Async generator that yields raw deltas (`content` tokens) as they arrive. */
export async function* streamChatCompletion(
  messages: ChatMessage[],
  {
    model = "gpt-4o-mini",
    apiKey = process.env.OPENAI_API_KEY!,
    extraHeaders = {},
    baseURL = "https://api.openai.com/v1",
    signal,
  }: StreamOpts = {},
) {
  const res = await fetch(`${baseURL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders,
    },
    body: JSON.stringify({ model, stream: true, messages }),
    signal,
  });

  if (!res.ok || !res.body) {
    throw new Error(`OpenAI stream failed: ${res.status} ${await res.text()}`);
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder("utf-8");
  let buf = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });

    // Parse Server-Sent Events
    let eol;
    while ((eol = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, eol).trim();
      buf = buf.slice(eol + 1);
      if (line.startsWith("data: ")) {
        const data = line.substring(6);
        if (data === "[DONE]") return;
        try {
          const payload = JSON.parse(data);
          const delta: string | undefined =
            payload.choices?.[0]?.delta?.content;
          if (delta) yield delta;
        } catch {
          /* ignore garbled chunks */
        }
      }
    }
  }
}
