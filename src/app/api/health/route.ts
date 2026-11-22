import { sql } from "drizzle-orm";
import { db } from "@/db/client";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Liveness + database readiness for load balancers and uptime monitors.
 * Public by design and deliberately minimal: it reveals only up/down, never
 * versions, hostnames, counts or error text.
 */
export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return NextResponse.json({ status: "ok" });
  } catch {
    return NextResponse.json({ status: "unavailable" }, { status: 503 });
  }
}
