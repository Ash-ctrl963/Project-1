import { EventEmitter } from "node:events";
import { Client } from "pg";
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";

/**
 * Real-time fan-out for order and table changes.
 *
 * Transport choice (a documented narrowing of ARCHITECTURE.md §11):
 * §11 specified Postgres LISTEN/NOTIFY feeding a WebSocket gateway run as a
 * separate process. The LISTEN/NOTIFY half is exactly as designed and is
 * what this file implements. The delivery half uses **Server-Sent Events
 * from a Next.js route handler** rather than a standalone WebSocket server,
 * because:
 *   - every event in Phase 5 flows server -> client only (new order, status
 *     change, table update); nothing needs client -> server over the socket,
 *     which is the main thing WebSockets buy over SSE;
 *   - SSE reconnects automatically in the browser, needs no extra client
 *     library, and survives proxies that mishandle WebSocket upgrades;
 *   - it keeps "one deployable unit" true (§2) instead of adding a second
 *     process to run, deploy, and health-check for a single-region app.
 * The §11 upgrade trigger is unchanged: if this ever goes multi-region or
 * NOTIFY throughput becomes the bottleneck, the publish side moves to Redis
 * pub/sub and the SSE route keeps its existing contract.
 *
 * Known limitation, same as §11 flagged: NOTIFY does not persist events for
 * a disconnected listener. Both consumers therefore fetch current state on
 * (re)connect and treat the stream as a change signal, never as the sole
 * source of truth.
 */

export type RealtimeEvent =
  | { type: "order.created"; restaurantId: string; orderId: string }
  | { type: "order.updated"; restaurantId: string; orderId: string; status: string }
  | { type: "table.updated"; restaurantId: string; tableId: string }
  | { type: "staff_request.created"; restaurantId: string; requestId: string }
  | { type: "staff_request.updated"; restaurantId: string; requestId: string; status: string };

const CHANNEL = "restaurant_events";

// Node's default max of 10 listeners is far too low here: every connected
// dashboard and every guest tracking page adds one.
const emitter = new EventEmitter();
emitter.setMaxListeners(0);

declare global {
  // eslint-disable-next-line no-var
  var __realtimeListener: Client | undefined;
}

/**
 * Opens the single dedicated LISTEN connection for this process, lazily.
 *
 * A dedicated `pg.Client` rather than a pooled connection: a LISTEN is bound
 * to its specific session, so borrowing from the shared pool would stop
 * receiving the moment that connection was recycled.
 */
async function ensureListener(): Promise<void> {
  if (global.__realtimeListener) return;

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  global.__realtimeListener = client;

  client.on("notification", (msg) => {
    if (!msg.payload) return;
    try {
      emitter.emit("event", JSON.parse(msg.payload) as RealtimeEvent);
    } catch {
      // A malformed payload must never take down the listener.
    }
  });

  client.on("error", (err) => {
    console.error("Realtime listener error, will re-open on next subscribe:", err);
    global.__realtimeListener = undefined;
    client.end().catch(() => {});
  });

  await client.connect();
  await client.query(`LISTEN ${CHANNEL}`);
}

/**
 * Subscribes to events for ONE restaurant. The tenant filter is applied here
 * on the server, not in the client, so a subscriber can never observe
 * another restaurant's activity even though all tenants share one channel.
 * Returns an unsubscribe function.
 */
export async function subscribe(
  restaurantId: string,
  onEvent: (event: RealtimeEvent) => void
): Promise<() => void> {
  await ensureListener();

  const handler = (event: RealtimeEvent) => {
    if (event.restaurantId === restaurantId) onEvent(event);
  };

  emitter.on("event", handler);
  return () => emitter.off("event", handler);
}

/**
 * Publishes an event. Call this INSIDE the same transaction as the write it
 * describes (pass the `tx`), so the notification is delivered only if that
 * transaction actually commits -- Postgres holds NOTIFY until commit. That
 * ordering is what prevents a dashboard from being told about an order that
 * then got rolled back.
 */
export async function publish(tx: Tx, event: RealtimeEvent): Promise<void> {
  await tx.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify(event)})`);
}
