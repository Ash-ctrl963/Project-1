// Phase 1 schema.
//
// Scope: identity, multi-tenant org structure, RBAC membership, sessions,
// audit log. Menu/order/payment/coupon models arrive in later phases per
// the roadmap in ARCHITECTURE.md — they are deliberately absent here.
//
// Multi-tenancy strategy (shared schema, row-scoped):
//   Every tenant-owned table carries a non-nullable `restaurant_id`. The
//   application NEVER accepts a client-supplied restaurantId for scoping —
//   it is always derived server-side from the caller's Membership (see
//   src/lib/tenant/context.ts). Postgres Row-Level Security policies
//   (drizzle/0001_rls.sql) enforce the same rule at the database layer as
//   defense-in-depth, keyed off a session variable the app sets per request.

import {
  pgTable,
  pgEnum,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

export const roleEnum = pgEnum("role", [
  "SUPER_ADMIN",
  "RESTAURANT_OWNER",
  "MANAGER",
  "RECEPTION",
  "KITCHEN",
  "STAFF",
]);

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

// A staff/admin login identity. Customers are NOT User rows — they are
// handled as guest sessions in a later phase, per the "no forced account
// creation" requirement.
export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    fullName: text("full_name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    emailUnique: uniqueIndex("users_email_unique").on(table.email),
  })
);

// Refresh-token session, tracked so it can be revoked (logout, password
// change, suspected compromise) without waiting for access-token expiry.
// Only a hash of the refresh token is stored — never the raw token.
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    refreshTokenHash: text("refresh_token_hash").notNull(),
    userAgent: text("user_agent"),
    ipAddress: text("ip_address"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userIdx: index("sessions_user_id_idx").on(table.userId),
    tokenHashUnique: uniqueIndex("sessions_refresh_token_hash_unique").on(
      table.refreshTokenHash
    ),
  })
);

// ---------------------------------------------------------------------------
// Tenant structure
// ---------------------------------------------------------------------------

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    // Used in public ordering URLs: /order/{slug}/{tableToken}
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    // Phase 11: where guests are sent to leave a review after their order
    // (an external review app). Null = built-in placeholder page. Validated
    // on write (src/lib/reviews/url.ts); only ever used as a redirect target
    // chosen by the restaurant, never taken from a request.
    reviewUrl: text("review_url"),
    // When true (and reviewUrl is set), guests are sent to the review page
    // right after placing/paying for their order instead of being offered a
    // button once the meal is paid or served.
    reviewRedirectOnOrder: boolean("review_redirect_on_order").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    slugUnique: uniqueIndex("restaurants_slug_unique").on(table.slug),
  })
);

export const branches = pgTable(
  "branches",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    address: text("address"),
    timezone: text("timezone").notNull().default("Asia/Kolkata"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    restaurantIdx: index("branches_restaurant_id_idx").on(table.restaurantId),
    nameUnique: uniqueIndex("branches_restaurant_id_name_unique").on(
      table.restaurantId,
      table.name
    ),
  })
);

// A user's role within one restaurant, optionally scoped further to one
// branch (null branchId = access to every branch of that restaurant). This
// is the sole source of truth for authorization: every tenant-sensitive
// query is derived from a Membership, never from a client-supplied id.
export const memberships = pgTable(
  "memberships",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    branchId: text("branch_id").references(() => branches.id, {
      onDelete: "cascade",
    }),
    role: roleEnum("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userRestaurantUnique: uniqueIndex("memberships_user_id_restaurant_id_unique").on(
      table.userId,
      table.restaurantId
    ),
    restaurantIdx: index("memberships_restaurant_id_idx").on(table.restaurantId),
    userIdx: index("memberships_user_id_idx").on(table.userId),
  })
);

// ---------------------------------------------------------------------------
// Tables (Phase 2)
// ---------------------------------------------------------------------------

// Reflects where a physical table currently is in the dine-in flow. Phase 2
// only sets this manually from the dashboard; automatic transitions driven
// by real orders arrive with the order state machine in Phase 5.
export const tableStatusEnum = pgEnum("table_status", [
  "AVAILABLE",
  "OCCUPIED",
  "ORDERING",
  "ORDERED",
  "PREPARING",
  "READY",
  "BILL_REQUESTED",
  "COMPLETED",
]);

export const tables = pgTable(
  "tables",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    name: text("name").notNull(), // e.g. "Table 1", "Patio 3"
    capacity: integer("capacity"),
    section: text("section"), // e.g. "Indoor", "Patio", "Rooftop"
    status: tableStatusEnum("status").notNull().default("AVAILABLE"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    restaurantIdx: index("tables_restaurant_id_idx").on(table.restaurantId),
    branchIdx: index("tables_branch_id_idx").on(table.branchId),
    nameUnique: uniqueIndex("tables_branch_id_name_unique").on(
      table.branchId,
      table.name
    ),
  })
);

// The secure, opaque credential embedded in a table's QR/NFC ordering URL
// (/order/{restaurantSlug}/{tableToken}). Kept as its own table rather than
// a column on `tables` so a compromised or worn-out QR code can be revoked
// and replaced (rotated) without losing the table's identity or history --
// only one token is active per table at a time, enforced at the app layer.
//
// Note for Phase 4 (guest ordering): looking up a table *by* its token is
// an unauthenticated, restaurant-unknown-in-advance request -- the same
// bootstrap shape as the membership carve-out in 0002_rls_own_membership_
// bootstrap.sql. That lookup will need either a narrow bypass or a
// dedicated "match by token" RLS carve-out; deliberately not added yet
// since Phase 2 has no code path that performs it.
export const tableTokens = pgTable(
  "table_tokens",
  {
    id: text("id").primaryKey(),
    // Denormalized from tables.restaurantId so RLS can scope this table
    // directly, the same way every other tenant-owned table does.
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    tableId: text("table_id")
      .notNull()
      .references(() => tables.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => ({
    tokenUnique: uniqueIndex("table_tokens_token_unique").on(table.token),
    tableIdx: index("table_tokens_table_id_idx").on(table.tableId),
    restaurantIdx: index("table_tokens_restaurant_id_idx").on(table.restaurantId),
  })
);

// ---------------------------------------------------------------------------
// Menu (Phase 3)
// ---------------------------------------------------------------------------
//
// Scoping decision: the menu belongs to the restaurant, not to an individual
// branch. The brief's admin nav lists a single "Menu" section (not
// per-branch menus), and per-branch availability overrides are a natural
// later addition on top of this, not a reason to fork the schema now.
//
// Money is stored as an integer count of the smallest currency unit
// ("cents", used here as the generic term regardless of currency -- for the
// INR default that's paise) specifically to avoid floating-point rounding
// errors in price arithmetic. Tax is stored the same way, as basis points
// (1/100 of a percent; 500 = 5.00%) rather than a decimal, for the same
// reason.
//
// Variants vs. add-ons -- a deliberate simplification of the brief's more
// general "required options / optional options" language: a menu item's
// variants form ONE required, single-select group (e.g. Size: Small/Medium/
// Large -- exactly one is chosen, `isDefault` marks the pre-selected one).
// Add-ons are independent optional, multi-select extras (e.g. Extra shot,
// Caramel), each simply included or not. Every example in the brief (coffee
// sizes, pizza sizes, extra cheese/jalapeno/mushroom) fits this shape
// exactly; a second required group (e.g. both Size AND Crust) would need a
// variant *group* concept this phase doesn't add, since nothing in scope
// needs it yet.
//
// No FK from any future order table to these rows: Phase 5's order_items
// will store a snapshot (name, price, chosen variant/add-on names and
// prices) at order time, never a live reference (see ARCHITECTURE.md §4).
// That is what makes real hard deletion of a menu item, variant, or add-on
// safe both now and after orders exist -- deleting one can never corrupt or
// change the total of a past order.

export const menuCategories = pgTable(
  "menu_categories",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    restaurantIdx: index("menu_categories_restaurant_id_idx").on(table.restaurantId),
    nameUnique: uniqueIndex("menu_categories_restaurant_id_name_unique").on(
      table.restaurantId,
      table.name
    ),
  })
);

export const menuItems = pgTable(
  "menu_items",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    // A category cannot be deleted while it still has items (enforced at
    // the app layer, backstopped here by "restrict") -- forces an explicit
    // move-or-delete-items-first decision rather than silently orphaning
    // or cascading away a whole category's menu.
    categoryId: text("category_id")
      .notNull()
      .references(() => menuCategories.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description"),
    priceCents: integer("price_cents").notNull(),
    imageUrl: text("image_url"),
    isVegetarian: boolean("is_vegetarian").notNull().default(false),
    dietaryTags: text("dietary_tags").array().notNull().default([]),
    isAvailable: boolean("is_available").notNull().default(true), // "86'd" / sold out today
    isPopular: boolean("is_popular").notNull().default(false),
    prepTimeMinutes: integer("prep_time_minutes"),
    taxRateBasisPoints: integer("tax_rate_basis_points"), // null = no item-level override yet
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true), // admin-hidden, vs. isAvailable's "sold out today"
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    restaurantIdx: index("menu_items_restaurant_id_idx").on(table.restaurantId),
    categoryIdx: index("menu_items_category_id_idx").on(table.categoryId),
    nameUnique: uniqueIndex("menu_items_restaurant_id_name_unique").on(
      table.restaurantId,
      table.name
    ),
  })
);

export const menuItemVariants = pgTable(
  "menu_item_variants",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    menuItemId: text("menu_item_id")
      .notNull()
      .references(() => menuItems.id, { onDelete: "cascade" }),
    name: text("name").notNull(), // e.g. "Small", "Medium", "Large"
    priceCents: integer("price_cents").notNull(), // absolute price when this variant is chosen
    isDefault: boolean("is_default").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    itemIdx: index("menu_item_variants_menu_item_id_idx").on(table.menuItemId),
    restaurantIdx: index("menu_item_variants_restaurant_id_idx").on(table.restaurantId),
    nameUnique: uniqueIndex("menu_item_variants_menu_item_id_name_unique").on(
      table.menuItemId,
      table.name
    ),
  })
);

export const menuAddons = pgTable(
  "menu_addons",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    menuItemId: text("menu_item_id")
      .notNull()
      .references(() => menuItems.id, { onDelete: "cascade" }),
    name: text("name").notNull(), // e.g. "Extra shot", "Extra cheese"
    priceCents: integer("price_cents").notNull().default(0),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    itemIdx: index("menu_addons_menu_item_id_idx").on(table.menuItemId),
    restaurantIdx: index("menu_addons_restaurant_id_idx").on(table.restaurantId),
    nameUnique: uniqueIndex("menu_addons_menu_item_id_name_unique").on(
      table.menuItemId,
      table.name
    ),
  })
);

// ---------------------------------------------------------------------------
// Coupons (Phase 4)
// ---------------------------------------------------------------------------
//
// Scope decision: `coupons` ships in Phase 4 (guest ordering + cart +
// coupons per the roadmap), but `coupon_redemptions` deliberately does NOT
// -- a redemption record only means something once there's a real order to
// redeem it against, and `orders` doesn't exist until Phase 5 (see
// ARCHITECTURE.md §4's snapshot-not-live-reference note, and §17's reasoning
// for why menu came before orders). This is the same kind of deliberate
// simplification as Phase 3's variants-vs-option-groups decision: building
// coupon_redemptions now would mean guessing at the order schema from inside
// coupon code, instead of the other way around.
//
// Consequence: `usageLimit` is recorded on the coupon itself so the shape is
// in place, but is NOT enforced yet -- there is nowhere yet to count actual
// redemptions against it. Enforcement arrives in Phase 5 alongside the order
// table it depends on. This is called out again in ARCHITECTURE.md and the
// README's known limitations so it isn't mistaken for an oversight.

export const couponDiscountTypeEnum = pgEnum("coupon_discount_type", ["PERCENT", "FIXED"]);

// What portion of the cart a coupon can discount. RESTAURANT applies to the
// whole cart; BRANCH/CATEGORY/ITEM narrow it to line items matching
// `scopeId` (interpreted according to `scope` -- see the column comment).
export const couponScopeEnum = pgEnum("coupon_scope", [
  "RESTAURANT",
  "BRANCH",
  "CATEGORY",
  "ITEM",
]);

export const coupons = pgTable(
  "coupons",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    // Normalized to uppercase at the app layer before every read/write, so
    // "SAVE10" and "save10" are always the same coupon.
    code: text("code").notNull(),
    description: text("description"),
    discountType: couponDiscountTypeEnum("discount_type").notNull(),
    // PERCENT: basis points off (500 = 5.00%). FIXED: an absolute
    // price_cents amount off. Same integer-cents rationale as menu pricing
    // (see the Menu section comment above) -- never a client-sent float.
    discountValue: integer("discount_value").notNull(),
    // Caps the discount for PERCENT coupons (e.g. "10% off, up to ₹100").
    // Ignored for FIXED, where discountValue is already an absolute cap.
    maxDiscountCents: integer("max_discount_cents"),
    // Null = no minimum. Compared against the pre-discount cart subtotal.
    minOrderAmountCents: integer("min_order_amount_cents"),
    scope: couponScopeEnum("scope").notNull().default("RESTAURANT"),
    // Meaning depends on `scope`: null when scope is RESTAURANT; a
    // branchId/categoryId/itemId (matching the scope) otherwise. Not a DB
    // foreign key -- the referenced table varies by scope -- so referential
    // validity is checked at the app layer (src/lib/coupons/service.ts)
    // instead, the same way categoryId is cross-checked in menu items.
    scopeId: text("scope_id"),
    // Null = unlimited. NOT YET ENFORCED -- see the file-level comment above.
    usageLimit: integer("usage_limit"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    restaurantIdx: index("coupons_restaurant_id_idx").on(table.restaurantId),
    codeUnique: uniqueIndex("coupons_restaurant_id_code_unique").on(
      table.restaurantId,
      table.code
    ),
  })
);

// ---------------------------------------------------------------------------
// Orders (Phase 5)
// ---------------------------------------------------------------------------
//
// THE SNAPSHOT RULE (ARCHITECTURE.md §4, promised since Phase 3): order rows
// carry NO foreign key into the menu. `menuItemId`/`variantId`/`addonId` are
// recorded as plain text for later analytics joins, deliberately without
// `references()`, and every name and price is copied in at order time. A
// later price change, rename, or hard-deleted menu item can therefore never
// alter or corrupt what a past order says it was. This is the single most
// important invariant in this file; if you add a column here, ask whether it
// too needs snapshotting rather than referencing.
//
// Money follows the same integer-minor-unit rule as menu and coupon pricing
// -- never a float, never a client-sent total. Every amount below is
// recomputed server-side by priceCart() at order time (see
// src/lib/orders/service.ts), never read from the request body.

export const orderStatusEnum = pgEnum("order_status", [
  "PENDING", // created, awaiting payment (Phase 6)
  "PAID",
  "CONFIRMED", // restaurant accepted it
  "PREPARING",
  "READY",
  "SERVED",
  "COMPLETED",
  "CANCELLED",
  "REFUNDED",
]);

// Phase 5 has no payment provider yet (that's Phase 6), so an order is
// created UNPAID and a staff member can record a cash/manual payment. The
// enum exists now so Phase 6 adds a value rather than reshaping the column.
export const paymentStatusEnum = pgEnum("payment_status", [
  "UNPAID",
  "PAID",
  "REFUNDED",
  "FAILED",
]);

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    // Restrict, not cascade: deleting a table must never delete its order
    // history. Phase 2 already prefers deactivating a table over deleting it.
    tableId: text("table_id")
      .notNull()
      .references(() => tables.id, { onDelete: "restrict" }),
    // Human-facing, per-restaurant sequential-ish number ("A-014") that staff
    // and guests can say out loud. Unique per restaurant, not globally.
    orderNumber: text("order_number").notNull(),
    // High-entropy credential for unauthenticated guest order tracking,
    // exactly the same reasoning as Phase 2's table tokens: the guest has no
    // account, so the token IS the credential, and it must not be a
    // guessable/enumerable internal id. Returned once at creation and used
    // in the tracking URL; never listed by any admin endpoint.
    trackingToken: text("tracking_token").notNull(),
    status: orderStatusEnum("status").notNull().default("PENDING"),
    paymentStatus: paymentStatusEnum("payment_status").notNull().default("UNPAID"),

    // --- Snapshotted totals (all recomputed server-side at creation) ---
    subtotalCents: integer("subtotal_cents").notNull(),
    taxCents: integer("tax_cents").notNull(),
    discountCents: integer("discount_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),

    // Coupon snapshot: the code as typed and the discount it actually gave.
    // No FK -- a coupon can be deleted or edited later without rewriting
    // history. The live link for usage-limit counting is couponRedemptions.
    couponCode: text("coupon_code"),

    // Optional guest contact, per the brief's "never force account creation".
    customerName: text("customer_name"),
    customerPhone: text("customer_phone"),
    customerEmail: text("customer_email"),
    // Phase 8: link to the repeat-customer record, set when the guest gave a
    // phone number. Deliberately NOT a foreign key (snapshot rule): deleting
    // or merging a customer must never touch order history.
    customerId: text("customer_id"),
    notes: text("notes"),

    placedAt: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    restaurantIdx: index("orders_restaurant_id_idx").on(table.restaurantId),
    branchIdx: index("orders_branch_id_idx").on(table.branchId),
    tableIdx: index("orders_table_id_idx").on(table.tableId),
    statusIdx: index("orders_status_idx").on(table.restaurantId, table.status),
    placedAtIdx: index("orders_placed_at_idx").on(table.restaurantId, table.placedAt),
    orderNumberUnique: uniqueIndex("orders_restaurant_id_order_number_unique").on(
      table.restaurantId,
      table.orderNumber
    ),
    customerIdx: index("orders_customer_id_idx").on(table.restaurantId, table.customerId),
    trackingTokenUnique: uniqueIndex("orders_tracking_token_unique").on(table.trackingToken),
  })
);

export const orderItems = pgTable(
  "order_items",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    // Intentionally NOT a foreign key -- see THE SNAPSHOT RULE above.
    menuItemId: text("menu_item_id").notNull(),
    categoryId: text("category_id"),
    variantId: text("variant_id"),
    // Snapshotted names/prices as they were when this order was placed.
    nameSnapshot: text("name_snapshot").notNull(),
    variantNameSnapshot: text("variant_name_snapshot"),
    unitPriceCents: integer("unit_price_cents").notNull(),
    quantity: integer("quantity").notNull(),
    lineSubtotalCents: integer("line_subtotal_cents").notNull(),
    taxCents: integer("tax_cents").notNull().default(0),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    orderIdx: index("order_items_order_id_idx").on(table.orderId),
    restaurantIdx: index("order_items_restaurant_id_idx").on(table.restaurantId),
  })
);

export const orderItemAddons = pgTable(
  "order_item_addons",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    orderItemId: text("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "cascade" }),
    // Not a foreign key -- see THE SNAPSHOT RULE above.
    addonId: text("addon_id").notNull(),
    nameSnapshot: text("name_snapshot").notNull(),
    priceCents: integer("price_cents").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    orderItemIdx: index("order_item_addons_order_item_id_idx").on(table.orderItemId),
    restaurantIdx: index("order_item_addons_restaurant_id_idx").on(table.restaurantId),
  })
);

// Append-only log of every status transition, with who made it. The brief
// asks for "timestamps for status transitions"; a dedicated table (rather
// than a widening set of *_at columns on orders) keeps the order row stable
// as the state machine grows, and gives staff-attribution and an
// auditable history for free.
export const orderStatusEvents = pgTable(
  "order_status_events",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    fromStatus: orderStatusEnum("from_status"), // null for the initial creation event
    toStatus: orderStatusEnum("to_status").notNull(),
    // Null when the system made the transition (e.g. order creation, or a
    // Phase 6 payment webhook) rather than a staff member.
    actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    orderIdx: index("order_status_events_order_id_idx").on(table.orderId),
    restaurantIdx: index("order_status_events_restaurant_id_idx").on(table.restaurantId),
  })
);

// The Phase 4 deferral, now resolved: this is what makes coupons.usageLimit
// enforceable. One row per successful redemption, written in the SAME
// transaction as the order it belongs to, with a unique index on orderId so
// a retry can never double-count a single order against the limit.
export const couponRedemptions = pgTable(
  "coupon_redemptions",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    couponId: text("coupon_id")
      .notNull()
      .references(() => coupons.id, { onDelete: "cascade" }),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    discountCents: integer("discount_cents").notNull(),
    // Denormalized so a per-guest limit can be counted later without
    // joining orders; null for guests who gave no contact details.
    customerPhone: text("customer_phone"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    couponIdx: index("coupon_redemptions_coupon_id_idx").on(table.couponId),
    restaurantIdx: index("coupon_redemptions_restaurant_id_idx").on(table.restaurantId),
    orderUnique: uniqueIndex("coupon_redemptions_order_id_unique").on(table.orderId),
  })
);

// ---------------------------------------------------------------------------
// Payments (Phase 6)
// ---------------------------------------------------------------------------
//
// THE TRUST RULE: an order becomes PAID only when a server-verified provider
// signature says so. Nothing a browser sends -- not a success callback, not
// a handler response -- is sufficient on its own. Two things enforce this:
//   1. `providerSignature` is verified with HMAC-SHA256 against the secret
//      (server-only) before any row here is written or any order changes.
//   2. `webhookEvents` below records every delivery by its provider event id
//      under a unique index, so a replayed or duplicated webhook is a
//      no-op rather than a second state change.
//
// Amounts are integer minor units like everything else. They are copied
// from the order at creation, never taken from the client -- and the
// amount the provider reports back is compared against this before the
// order is marked paid, so a tampered checkout amount fails verification
// rather than silently underpaying.

export const paymentProviderEnum = pgEnum("payment_provider", [
  "RAZORPAY",
  // Cash/card handled at the table by staff. Present from the start so the
  // manual path Phase 5 shipped has a real representation here rather than
  // being an absence of data.
  "MANUAL",
]);

export const paymentAttemptStatusEnum = pgEnum("payment_attempt_status", [
  "CREATED", // provider order created, guest hasn't paid yet
  "AUTHORIZED", // provider captured/authorized, verified by signature
  "FAILED",
  "CANCELLED",
  "REFUNDED",
]);

export const payments = pgTable(
  "payments",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    // Restrict, not cascade: payment records outlive nothing. An order with
    // payment history must not be deletable out from under its money trail.
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    provider: paymentProviderEnum("provider").notNull(),
    status: paymentAttemptStatusEnum("status").notNull().default("CREATED"),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("INR"),

    // Provider identifiers. `providerOrderId` exists from creation;
    // `providerPaymentId` only appears once the guest actually pays.
    providerOrderId: text("provider_order_id"),
    providerPaymentId: text("provider_payment_id"),
    providerSignature: text("provider_signature"),

    failureReason: text("failure_reason"),
    // Full provider payload, kept for reconciliation and dispute handling.
    // Never rendered to a guest.
    rawPayload: jsonb("raw_payload"),

    authorizedAt: timestamp("authorized_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    restaurantIdx: index("payments_restaurant_id_idx").on(table.restaurantId),
    orderIdx: index("payments_order_id_idx").on(table.orderId),
    // A provider payment id may only ever be recorded once across the whole
    // platform. This is the hard backstop behind idempotent webhook
    // handling: even if two deliveries race past the application check,
    // the second insert fails rather than paying an order twice.
    providerPaymentUnique: uniqueIndex("payments_provider_payment_id_unique").on(
      table.providerPaymentId
    ),
    providerOrderIdx: index("payments_provider_order_id_idx").on(table.providerOrderId),
  })
);

export const refunds = pgTable(
  "refunds",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    paymentId: text("payment_id")
      .notNull()
      .references(() => payments.id, { onDelete: "restrict" }),
    // Partial refunds are supported by storing an amount rather than a flag.
    amountCents: integer("amount_cents").notNull(),
    reason: text("reason"),
    providerRefundId: text("provider_refund_id"),
    // Who authorized it. Null for a provider-initiated refund (e.g. a
    // chargeback arriving by webhook with no staff member involved).
    actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    rawPayload: jsonb("raw_payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    restaurantIdx: index("refunds_restaurant_id_idx").on(table.restaurantId),
    paymentIdx: index("refunds_payment_id_idx").on(table.paymentId),
    providerRefundUnique: uniqueIndex("refunds_provider_refund_id_unique").on(
      table.providerRefundId
    ),
  })
);

// Idempotency ledger for inbound webhooks.
//
// Deliberately NOT tenant-scoped with a restaurant_id: a webhook arrives
// before we know which tenant it belongs to (that's resolved by looking up
// the payment), and the whole point is to record the delivery even when it
// can't be matched to anything. It carries no tenant data -- only the
// provider's own event id and payload -- so it sits outside RLS by design,
// which drizzle/0012 documents explicitly rather than leaving as an
// oversight.
export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: text("id").primaryKey(),
    provider: paymentProviderEnum("provider").notNull(),
    // The provider's own unique id for this delivery. The unique index on
    // it is what makes replay a no-op.
    providerEventId: text("provider_event_id").notNull(),
    eventType: text("event_type").notNull(),
    signatureValid: boolean("signature_valid").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    processingError: text("processing_error"),
    rawPayload: jsonb("raw_payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    eventUnique: uniqueIndex("webhook_events_provider_event_id_unique").on(
      table.provider,
      table.providerEventId
    ),
  })
);

// ---------------------------------------------------------------------------
// Audit logging
// ---------------------------------------------------------------------------

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: text("id").primaryKey(),
    // Null only for platform-level (SUPER_ADMIN) actions with no tenant.
    restaurantId: text("restaurant_id").references(() => restaurants.id, {
      onDelete: "set null",
    }),
    actorUserId: text("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    action: text("action").notNull(), // e.g. "auth.login", "membership.create"
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    metadata: jsonb("metadata"),
    ipAddress: text("ip_address"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    restaurantIdx: index("audit_logs_restaurant_id_idx").on(table.restaurantId),
    actorIdx: index("audit_logs_actor_user_id_idx").on(table.actorUserId),
    actionIdx: index("audit_logs_action_idx").on(table.action),
  })
);

// ---------------------------------------------------------------------------
// Relations (for query API ergonomics)
// ---------------------------------------------------------------------------

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(memberships),
  sessions: many(sessions),
}));

export const restaurantsRelations = relations(restaurants, ({ many }) => ({
  branches: many(branches),
  memberships: many(memberships),
}));

export const branchesRelations = relations(branches, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [branches.restaurantId],
    references: [restaurants.id],
  }),
  memberships: many(memberships),
  tables: many(tables),
}));

export const tablesRelations = relations(tables, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [tables.restaurantId],
    references: [restaurants.id],
  }),
  branch: one(branches, {
    fields: [tables.branchId],
    references: [branches.id],
  }),
  tokens: many(tableTokens),
}));

export const tableTokensRelations = relations(tableTokens, ({ one }) => ({
  table: one(tables, {
    fields: [tableTokens.tableId],
    references: [tables.id],
  }),
  restaurant: one(restaurants, {
    fields: [tableTokens.restaurantId],
    references: [restaurants.id],
  }),
}));

export const membershipsRelations = relations(memberships, ({ one }) => ({
  user: one(users, { fields: [memberships.userId], references: [users.id] }),
  restaurant: one(restaurants, {
    fields: [memberships.restaurantId],
    references: [restaurants.id],
  }),
  branch: one(branches, {
    fields: [memberships.branchId],
    references: [branches.id],
  }),
}));

export const menuCategoriesRelations = relations(menuCategories, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [menuCategories.restaurantId],
    references: [restaurants.id],
  }),
  items: many(menuItems),
}));

export const menuItemsRelations = relations(menuItems, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [menuItems.restaurantId],
    references: [restaurants.id],
  }),
  category: one(menuCategories, {
    fields: [menuItems.categoryId],
    references: [menuCategories.id],
  }),
  variants: many(menuItemVariants),
  addons: many(menuAddons),
}));

export const menuItemVariantsRelations = relations(menuItemVariants, ({ one }) => ({
  restaurant: one(restaurants, {
    fields: [menuItemVariants.restaurantId],
    references: [restaurants.id],
  }),
  menuItem: one(menuItems, {
    fields: [menuItemVariants.menuItemId],
    references: [menuItems.id],
  }),
}));

export const menuAddonsRelations = relations(menuAddons, ({ one }) => ({
  restaurant: one(restaurants, {
    fields: [menuAddons.restaurantId],
    references: [restaurants.id],
  }),
  menuItem: one(menuItems, {
    fields: [menuAddons.menuItemId],
    references: [menuItems.id],
  }),
}));

export const couponsRelations = relations(coupons, ({ one }) => ({
  restaurant: one(restaurants, {
    fields: [coupons.restaurantId],
    references: [restaurants.id],
  }),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [orders.restaurantId],
    references: [restaurants.id],
  }),
  branch: one(branches, { fields: [orders.branchId], references: [branches.id] }),
  table: one(tables, { fields: [orders.tableId], references: [tables.id] }),
  items: many(orderItems),
  statusEvents: many(orderStatusEvents),
}));

export const orderItemsRelations = relations(orderItems, ({ one, many }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
  addons: many(orderItemAddons),
}));

export const orderItemAddonsRelations = relations(orderItemAddons, ({ one }) => ({
  orderItem: one(orderItems, {
    fields: [orderItemAddons.orderItemId],
    references: [orderItems.id],
  }),
}));

export const orderStatusEventsRelations = relations(orderStatusEvents, ({ one }) => ({
  order: one(orders, { fields: [orderStatusEvents.orderId], references: [orders.id] }),
  actor: one(users, { fields: [orderStatusEvents.actorUserId], references: [users.id] }),
}));

export const couponRedemptionsRelations = relations(couponRedemptions, ({ one }) => ({
  coupon: one(coupons, { fields: [couponRedemptions.couponId], references: [coupons.id] }),
  order: one(orders, { fields: [couponRedemptions.orderId], references: [orders.id] }),
}));

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Restaurant = typeof restaurants.$inferSelect;
export type NewRestaurant = typeof restaurants.$inferInsert;
export type Branch = typeof branches.$inferSelect;
export type Membership = typeof memberships.$inferSelect;
export type NewMembership = typeof memberships.$inferInsert;
export type AuditLog = typeof auditLogs.$inferSelect;
export type Role = (typeof roleEnum.enumValues)[number];
export type Table = typeof tables.$inferSelect;
export type NewTable = typeof tables.$inferInsert;
export type TableToken = typeof tableTokens.$inferSelect;
export type TableStatus = (typeof tableStatusEnum.enumValues)[number];
export type MenuCategory = typeof menuCategories.$inferSelect;
export type NewMenuCategory = typeof menuCategories.$inferInsert;
export type MenuItem = typeof menuItems.$inferSelect;
export type NewMenuItem = typeof menuItems.$inferInsert;
export type MenuItemVariant = typeof menuItemVariants.$inferSelect;
export type NewMenuItemVariant = typeof menuItemVariants.$inferInsert;
export type MenuAddon = typeof menuAddons.$inferSelect;
export type NewMenuAddon = typeof menuAddons.$inferInsert;
export type Coupon = typeof coupons.$inferSelect;
export type NewCoupon = typeof coupons.$inferInsert;
export type CouponDiscountType = (typeof couponDiscountTypeEnum.enumValues)[number];
export type CouponScope = (typeof couponScopeEnum.enumValues)[number];
export type Order = typeof orders.$inferSelect;
export type NewOrder = typeof orders.$inferInsert;
export type OrderItem = typeof orderItems.$inferSelect;
export type OrderItemAddon = typeof orderItemAddons.$inferSelect;
export type OrderStatusEvent = typeof orderStatusEvents.$inferSelect;
export type CouponRedemption = typeof couponRedemptions.$inferSelect;
export type OrderStatus = (typeof orderStatusEnum.enumValues)[number];
export type PaymentStatus = (typeof paymentStatusEnum.enumValues)[number];

export const paymentsRelations = relations(payments, ({ one, many }) => ({
  order: one(orders, { fields: [payments.orderId], references: [orders.id] }),
  restaurant: one(restaurants, {
    fields: [payments.restaurantId],
    references: [restaurants.id],
  }),
  refunds: many(refunds),
}));

export const refundsRelations = relations(refunds, ({ one }) => ({
  payment: one(payments, { fields: [refunds.paymentId], references: [payments.id] }),
  actor: one(users, { fields: [refunds.actorUserId], references: [users.id] }),
}));

export type Payment = typeof payments.$inferSelect;
export type NewPayment = typeof payments.$inferInsert;
export type Refund = typeof refunds.$inferSelect;
export type WebhookEvent = typeof webhookEvents.$inferSelect;
export type PaymentProvider = (typeof paymentProviderEnum.enumValues)[number];
export type PaymentAttemptStatus = (typeof paymentAttemptStatusEnum.enumValues)[number];

// ---------------------------------------------------------------------------
// Staff requests (Phase 7)
// ---------------------------------------------------------------------------
//
// A guest at a table can ask for help ("call staff"), ask for the bill, or
// ask for water, without placing an order. Each is a small ticket with its
// own tiny lifecycle (PENDING -> ACKNOWLEDGED -> RESOLVED), separate from
// the order state machine because it isn't tied to an order.
//
// Like orders, there are no FKs into the menu; the table FK is `restrict`
// so a table with request history can't be hard-deleted.

export const staffRequestTypeEnum = pgEnum("staff_request_type", [
  "CALL_STAFF",
  "REQUEST_BILL",
  "WATER",
  "ASSISTANCE",
]);

export const staffRequestStatusEnum = pgEnum("staff_request_status", [
  "PENDING",
  "ACKNOWLEDGED",
  "RESOLVED",
]);

export const staffRequests = pgTable(
  "staff_requests",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    tableId: text("table_id")
      .notNull()
      .references(() => tables.id, { onDelete: "restrict" }),
    // Optional: set when raised from an order tracking page. Plain text, no
    // FK, following the snapshot rule for order-adjacent history.
    orderId: text("order_id"),
    type: staffRequestTypeEnum("type").notNull(),
    status: staffRequestStatusEnum("status").notNull().default("PENDING"),
    note: text("note"),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    handledByUserId: text("handled_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    restaurantStatusIdx: index("staff_requests_restaurant_id_status_idx").on(
      t.restaurantId,
      t.status
    ),
    tableIdx: index("staff_requests_table_id_idx").on(t.tableId),
  })
);

export const staffRequestsRelations = relations(staffRequests, ({ one }) => ({
  table: one(tables, { fields: [staffRequests.tableId], references: [tables.id] }),
}));

export type StaffRequest = typeof staffRequests.$inferSelect;
export type StaffRequestType = (typeof staffRequestTypeEnum.enumValues)[number];
export type StaffRequestStatus = (typeof staffRequestStatusEnum.enumValues)[number];

// ---------------------------------------------------------------------------
// Customers (Phase 8)
// ---------------------------------------------------------------------------
//
// Guests never need an account. A customer record exists only when a guest
// volunteers a phone number at checkout, and is keyed by the *normalised*
// phone within a restaurant (the same person at two restaurants is two
// customers -- tenants never share data). Spend, order counts and repeat
// status are always computed from orders, never stored, so they can't drift.

export const customers = pgTable(
  "customers",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    phone: text("phone").notNull(), // normalised: digits with optional leading +
    name: text("name"),
    email: text("email"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    restaurantIdx: index("customers_restaurant_id_idx").on(t.restaurantId),
    phoneUnique: uniqueIndex("customers_restaurant_id_phone_unique").on(t.restaurantId, t.phone),
  })
);

export type Customer = typeof customers.$inferSelect;
