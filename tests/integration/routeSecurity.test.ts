import { describe, it, expect, beforeEach, vi } from "vitest";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { createId } from "@paralleldrive/cuid2";
import { resetDatabase } from "../helpers/db";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import { withRlsContext } from "@/db/client";
import { users, memberships } from "@/db/schema";

/**
 * Route-level security sweep.
 *
 * The cookie store and current-user lookup are swapped for test doubles so
 * every real route handler can be called directly. This guards the whole API
 * surface by construction: a NEW route that forgets authentication fails the
 * first test below until it is either fixed or consciously added to PUBLIC.
 */
let currentUserId: string | null = null;

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/auth/session", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    getCurrentUser: async () => {
      if (!currentUserId) return null;
      const { db } = await import("@/db/client");
      const { users: u } = await import("@/db/schema");
      const { eq } = await import("drizzle-orm");
      const [row] = await db.select().from(u).where(eq(u.id, currentUserId)).limit(1);
      return row ?? null;
    },
  };
});

const API_ROOT = path.resolve(__dirname, "../../src/app/api");

/** Routes that are intentionally reachable without a staff login, and why. */
const PUBLIC: Record<string, string> = {
  "auth/login": "credentials in body",
  "auth/register": "creates the account",
  "auth/refresh": "uses the refresh cookie",
  "auth/logout": "clears cookies",
  "auth/session": "reports whether a session exists",
  "order/[slug]/[tableToken]": "guest: QR token is the credential",
  "order/[slug]/cart": "guest: table token in body",
  "order/[slug]/checkout": "guest: table token in body",
  "order/[slug]/menu": "guest: public menu",
  "order/[slug]/staff-requests": "guest: table token in body",
  "order/track/[trackingToken]": "guest: tracking token is the credential",
  "order/track/[trackingToken]/staff-requests": "guest: tracking token",
  "payments/intent": "guest: tracking token",
  "payments/verify": "guest: provider signature verified server-side",
  "payments/webhook": "provider: HMAC signature verified",
  health: "liveness probe; returns only ok/unavailable",
};

function listRoutes(dir: string, base = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listRoutes(full, base ? `${base}/${name}` : name));
    else if (name === "route.ts") out.push(base);
  }
  return out;
}

// Vite can't resolve a template-string import more than one directory deep,
// so every route module is registered up front with a glob instead.
const routeModules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<Record<string, unknown>>>;
  }
).glob("../../src/app/api/**/route.ts");

async function loadRoute(route: string): Promise<Record<string, unknown>> {
  const loader = routeModules[`../../src/app/api/${route}/route.ts`];
  if (!loader) throw new Error(`No route module found for ${route}`);
  return loader();
}

const METHODS = ["GET", "POST", "PATCH", "PUT", "DELETE"] as const;

async function call(route: string, method: string, body?: unknown) {
  const mod = await loadRoute(route);
  const handler = mod[method] as (req: Request, ctx: unknown) => Promise<Response>;
  const params: Record<string, string> = {};
  for (const m of route.matchAll(/\[(\w+)\]/g)) params[m[1]!] = "does-not-exist-123456";
  const ctx = { params: Object.assign(Promise.resolve(params), params) };
  const req = new Request(`http://localhost/api/${route}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined || method === "GET" ? undefined : JSON.stringify(body),
  });
  return handler(req, ctx);
}

describe("every non-public API route requires authentication", () => {
  beforeEach(() => {
    currentUserId = null;
  });

  const routes = listRoutes(API_ROOT);

  it("finds the route files", () => {
    expect(routes.length).toBeGreaterThan(30);
  });

  it("the PUBLIC allowlist has no stale entries", () => {
    for (const r of Object.keys(PUBLIC)) expect(routes).toContain(r);
  });

  for (const route of routes.filter((r) => !(r in PUBLIC))) {
    it(`unauthenticated → 401: ${route}`, async () => {
      const mod = await loadRoute(route);
      const methods = METHODS.filter((m) => typeof mod[m] === "function");
      expect(methods.length).toBeGreaterThan(0);
      for (const m of methods) {
        const res = await call(route, m, {});
        expect(res.status, `${m} /api/${route}`).toBe(401);
      }
    });
  }
});

describe("role enforcement with a real KITCHEN membership", () => {
  let kitchenUserId = "";

  beforeEach(async () => {
    await resetDatabase();
    const { restaurant } = await registerRestaurantOwner({
      fullName: "Owner",
      email: "owner@roles.test",
      password: "SuperSecret123!",
      restaurantName: "Roles Cafe",
    });
    kitchenUserId = createId();
    await withRlsContext({ bypassRls: true }, async (tx) => {
      await tx.insert(users).values({
        id: kitchenUserId,
        email: "cook@roles.test",
        fullName: "Cook",
        passwordHash: "x",
      } as never);
      await tx.insert(memberships).values({
        id: createId(),
        userId: kitchenUserId,
        restaurantId: restaurant.id,
        role: "KITCHEN",
      } as never);
    });
    currentUserId = kitchenUserId;
  });

  // [route, method, body]: everything a kitchen account must NOT be able to reach.
  const FORBIDDEN_FOR_KITCHEN: [string, string, unknown][] = [
    ["analytics", "GET", undefined],
    ["customers", "GET", undefined],
    ["customers/[customerId]", "GET", undefined],
    ["ai/insights", "GET", undefined],
    ["ai/assistant", "POST", { question: "What is my revenue?" }],
    ["coupons", "POST", { code: "X" }],
    ["menu/categories", "POST", { name: "X" }],
    ["menu/items", "POST", { name: "X" }],
    ["branches", "POST", { name: "X" }],
    ["tables", "POST", { name: "X" }],
    ["tables/[tableId]/rotate-token", "POST", {}],
    ["orders/[orderId]/refund", "POST", {}],
    ["settings/review", "GET", undefined],
    ["settings/review", "PUT", { reviewUrl: "https://example.com" }],
    ["staff-requests", "GET", undefined],
    ["staff-requests/[requestId]/status", "PATCH", { status: "RESOLVED" }],
  ];

  for (const [route, method, body] of FORBIDDEN_FOR_KITCHEN) {
    it(`KITCHEN gets 403 on ${method} /api/${route}`, async () => {
      const res = await call(route, method, body);
      expect(res.status).toBe(403);
    });
  }

  it("KITCHEN can still read the order list they work from", async () => {
    const res = await call("orders", "GET");
    expect(res.status).toBe(200);
  });
});
