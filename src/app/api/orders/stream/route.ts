import { requireTenantContext } from "@/lib/auth/requireContext";
import { subscribe, type RealtimeEvent } from "@/lib/realtime/bus";

// A streaming response must not be statically optimised or buffered.
export const dynamic = "force-dynamic";

/**
 * Server-Sent Events stream of order/table changes for the caller's
 * restaurant.
 *
 * Tenant scoping happens HERE, on the server: the restaurant id comes from
 * the authenticated membership and is passed to subscribe(), which filters
 * before anything reaches the socket. A client cannot ask for another
 * restaurant's stream, because it never gets to name one.
 *
 * See src/lib/realtime/bus.ts for why SSE rather than the WebSocket gateway
 * ARCHITECTURE.md §11 originally sketched.
 */
export async function GET(request: Request) {
  const guard = await requireTenantContext();
  if (!guard.ok) return guard.response;

  const restaurantId = guard.context.restaurant.id;
  const encoder = new TextEncoder();

  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    async start(controller) {
      function send(payload: unknown, event?: string) {
        try {
          const prefix = event ? `event: ${event}\n` : "";
          controller.enqueue(encoder.encode(`${prefix}data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          // Client vanished mid-write; cleanup runs via the abort handler.
        }
      }

      // Tells the client the stream is live, so it can distinguish "connected
      // with nothing happening yet" from "still connecting".
      send({ ok: true }, "ready");

      unsubscribe = await subscribe(restaurantId, (event: RealtimeEvent) => {
        send(event, event.type);
      });

      // Comment-only heartbeat: keeps proxies and load balancers from
      // reaping an idle connection during a quiet period in the restaurant.
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          /* closed */
        }
      }, 25_000);

      request.signal.addEventListener("abort", () => {
        unsubscribe?.();
        if (heartbeat) clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      unsubscribe?.();
      if (heartbeat) clearInterval(heartbeat);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Disables response buffering on nginx, which would otherwise hold
      // events until the buffer filled and defeat the whole point.
      "X-Accel-Buffering": "no",
    },
  });
}
