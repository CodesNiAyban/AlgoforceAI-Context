import type { NextRequest } from "next/server";
import {
  snapshotHealth,
  type HealthSnapshot,
} from "@/app/actions/checkServiceStatus";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let interval: NodeJS.Timeout | null = null;
      let hb: NodeJS.Timeout | null = null;
      let lastJSON: string | null = null;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (interval) clearInterval(interval);
        if (hb) clearInterval(hb);
        try {
          controller.close();
        } catch {
          /* noop */
        }
      };

      const enqueue = (s: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(s));
        } catch {
          cleanup();
        }
      };

      const send = (event: string, data: unknown) => {
        enqueue(`event: ${event}\n`);
        enqueue(`data: ${JSON.stringify(data)}\n\n`);
      };

      const heartbeat = () => enqueue(`: ping\n\n`);

      enqueue(`retry: 3000\n\n`);

      const tick = async () => {
        try {
          const snap: HealthSnapshot = await snapshotHealth();
          const nextJSON = JSON.stringify(snap);
          if (nextJSON !== lastJSON) {
            lastJSON = nextJSON;
            send("health", snap);
          }
        } catch {
          const fallback: HealthSnapshot = {
            internetOk: false,
            redisTcpOk: false,
            redisReadonly: false,
            mode: "Unavailable",
            stamp: Date.now(),
            blocker: "global",
            reasons: ["probe_failed"],
          };
          const nextJSON = JSON.stringify(fallback);
          if (nextJSON !== lastJSON) {
            lastJSON = nextJSON;
            send("health", fallback);
          }
        }
      };

      await tick();
      interval = setInterval(() => void tick(), 2_000);
      hb = setInterval(heartbeat, 15_000);

      const onAbort = () => cleanup();
      if (req.signal.aborted) onAbort();
      req.signal.addEventListener("abort", onAbort, { once: true });
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
