// app/lib/chat-url.ts
export type ChatUrlOpts = {
  base?: string; // window.location.origin (client) or absolute origin (server)
  conversationId?: string; // optional → /chat/:id or /new
  model?: string;
  userId?: string; // impersonation target
  msg?: string; // message id anchor
  from?: string; // e.g. "order"
  preserve?: URLSearchParams | Record<string, string | string[] | undefined>;
};

function applyPreserve(target: URLSearchParams, src: ChatUrlOpts["preserve"]) {
  if (!src) return;
  if (src instanceof URLSearchParams) {
    for (const [k, v] of src.entries()) target.set(k, v);
    return;
  }
  // Record<string, string | string[] | undefined>
  for (const key of Object.keys(src)) {
    const val = src[key];
    if (val === undefined) continue;
    if (Array.isArray(val)) {
      // keep first value (URLs rarely need multi-valued params here)
      if (val[0] !== undefined) target.set(key, String(val[0]));
    } else {
      target.set(key, String(val));
    }
  }
}

export function buildChatUrl(opts: ChatUrlOpts): string {
  const {
    base = "",
    conversationId,
    model,
    userId,
    msg,
    from,
    preserve,
  } = opts;

  // Use an absolute base only to construct; we'll return a relative URL.
  const path = conversationId ? `/chat/${conversationId}` : "/new";
  const url = new URL(path, base || "http://localhost");

  // 1) start from preserved params
  const merged = new URLSearchParams();
  applyPreserve(merged, preserve);

  // 2) explicit overrides (only set when provided)
  if (model) merged.set("model", model);
  if (userId) merged.set("userId", userId);
  if (msg) merged.set("msg", msg);
  if (from) merged.set("from", from);

  url.search = merged.toString();

  // Return a relative href
  return `${url.pathname}${url.search}`;
}
