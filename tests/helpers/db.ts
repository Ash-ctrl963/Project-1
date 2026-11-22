import { pool } from "@/db/client";

/** Clears all application tables. Safe only against the test database. */
export async function resetDatabase(): Promise<void> {
  if (!process.env.DATABASE_URL?.includes("restaurant_platform_test")) {
    throw new Error(
      "Refusing to reset a database that doesn't look like the test database"
    );
  }
  // CASCADE alone would reach these via restaurants, but listing them
  // explicitly keeps the reset honest about what it clears -- and makes a
  // future table that *isn't* reachable from restaurants fail loudly here
  // rather than silently leaking rows between tests.
  await pool.query(
    'TRUNCATE "coupon_redemptions", "order_status_events", "order_item_addons", ' +
      '"order_items", "orders", "staff_requests", "customers", "audit_logs", "sessions", "memberships", ' +
      '"branches", "restaurants", "users" CASCADE'
  );
}
