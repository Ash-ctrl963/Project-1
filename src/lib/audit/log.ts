import { createId } from "@paralleldrive/cuid2";
import { withRlsContext } from "@/db/client";
import { auditLogs } from "@/db/schema";

export interface AuditEvent {
  action: string;
  actorUserId?: string | null;
  restaurantId?: string | null;
  entityType?: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}

/**
 * Every authentication and authorization-relevant event is recorded here.
 * Failures are logged too (e.g. "auth.login_failed") -- audit logs exist
 * precisely to reconstruct what happened, including what didn't work.
 *
 * Runs with an explicit RLS bypass: this is a trusted, server-only write
 * path whose restaurantId (when present) was already resolved by
 * already-authorized code -- never client input -- and some events are
 * inherently tenant-less (a failed login for an unknown email, a platform
 * action) so restaurant_id is legitimately NULL, which the normal
 * tenant-match policy would otherwise reject outright.
 */
export async function recordAuditEvent(event: AuditEvent): Promise<void> {
  await withRlsContext({ bypassRls: true }, async (tx) => {
    await tx.insert(auditLogs).values({
      id: createId(),
      action: event.action,
      actorUserId: event.actorUserId ?? null,
      restaurantId: event.restaurantId ?? null,
      entityType: event.entityType ?? null,
      entityId: event.entityId ?? null,
      metadata: event.metadata ?? null,
      ipAddress: event.ipAddress ?? null,
    });
  });
}
