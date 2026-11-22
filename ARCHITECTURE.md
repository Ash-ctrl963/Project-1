# Architecture — Restaurant Ordering & Operations Platform

Status: Phase 1, 2, and 3 implemented and tested (accounts, multi-tenancy,
base dashboard, branches, tables, secure QR ordering tokens, menu
management). Everything below describes the target end-state system;
sections are marked **[Phase 1 — built]**, **[Phase 2 — built]**,
**[Phase 3 — built]**, or **[Planned — Phase N]** throughout.

---

## 1. Product architecture

Three cooperating surfaces on one shared backend and database:

- **Guest ordering surface** — no login, reached via a per-table QR/NFC URL
  (`/order/{restaurantSlug}/{tableToken}`). Menu → cart → coupon → checkout →
  payment → tracking. *(Planned — Phase 4-7)*
- **Restaurant admin surface** — authenticated, role-gated dashboard for
  owners/managers/staff: orders, tables, menu, coupons, customers, analytics,
  staff, settings. *(Phase 1 built the shell and auth; Phase 2 added
  branches and table management; remaining features arrive Phase 3-9)*
- **AI layer** — a read-only intelligence surface *on top of* the
  transactional system, never inside it. It answers questions and analyzes
  trends; it never computes a bill or executes a transaction. *(Planned —
  Phase 9)*

The unifying constraint, stated once so it isn't repeated in every section
below: **the server is the only source of truth for prices, totals, payment
state, and authorization.** Nothing the client sends is trusted for any of
those four things.

---

## 2. System architecture

```
                          ┌───────────────────────────┐
                          │        Next.js App         │
                          │  (single deployable unit)  │
                          │                             │
   Guest browser ───HTTP──▶  App Router pages (RSC)     │
   Staff browser ───HTTP──▶  Route Handlers (REST API)  │───▶ PostgreSQL
   Realtime client ─WS────▶  Realtime gateway           │      (primary
                          │                             │       store)
                          └──────────────┬──────────────┘
                                         │
                        ┌────────────────┼────────────────┐
                        ▼                ▼                ▼
                  Payment provider   Object storage   AI provider
                  (Razorpay)         (S3-compatible,  (tool-calling,
                  webhooks + API      menu images)     read-only DB access)
```

Single Next.js deployable for both UI and API in Phase 1-8 (justified in
§3); the realtime gateway and AI layer are logically separate services from
day one so either can be extracted into its own process later without a
rewrite (see §11, §12).

---

## 3. Technology stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js 14 (App Router), TypeScript, Tailwind | Server components for tenant-scoped, auth-gated pages without a separate API round-trip; one codebase for guest + admin surfaces |
| Backend | Next.js Route Handlers | Co-located with the frontend at this scale (one team, one deploy); §14 calls out when to split it out |
| Database | PostgreSQL | Relational integrity for orders/payments/coupons is non-negotiable; Row-Level Security is a first-class multi-tenancy tool (§5) |
| ORM | **Drizzle ORM** (`drizzle-orm` + `pg`) | *Deviates from the brief's Prisma-first preference — recorded here since the brief asked deviations be explained.* Drizzle is pure TypeScript over the standard `pg` driver: no native query-engine binary to download, install, or version-match per platform. Migrations are plain, reviewable SQL (important when migrations include RLS policies, as they do here) rather than a generated engine's abstraction. Prisma remains a reasonable alternative; this is a "which reviewable-migration TypeScript ORM" choice, not a rejection of Prisma's model. |
| Auth | Custom JWT (`jose`) + `bcryptjs`, httpOnly cookies | Full control over token claims and multi-tenant session shape (§6); a library like NextAuth adds a provider abstraction this project doesn't need |
| Real-time | Postgres `LISTEN/NOTIFY` → WebSocket gateway (see §11) | Avoids a second stateful system (Redis pub/sub) for Phase 1-8 scale; upgrade path documented |
| Payments | Razorpay | Required by the brief for the India market |
| Storage | S3-compatible object storage | Menu images, receipts; standard, swappable across providers |
| Testing | Vitest against a real Postgres test database | Mocking the DB layer would hide exactly the RLS/tenant-scoping bugs that matter most here — see the project README for a concrete example this caught during Phase 1 |

---

## 4. Database ERD

Phase 1 implements the top block (identity/tenant/RBAC). Everything below
the line is the target schema for later phases, shown here so the two can be
designed against each other now rather than bolted on later.

```mermaid
erDiagram
  USERS ||--o{ MEMBERSHIPS : has
  USERS ||--o{ SESSIONS : has
  RESTAURANTS ||--o{ BRANCHES : has
  RESTAURANTS ||--o{ MEMBERSHIPS : grants
  BRANCHES ||--o{ MEMBERSHIPS : scopes
  RESTAURANTS ||--o{ AUDIT_LOGS : scopes
  BRANCHES ||--o{ TABLES : has
  TABLES ||--o{ TABLE_TOKENS : has

  %% --- Phase 1, built ---
  USERS {
    text id PK
    text email UK
    text password_hash
    text full_name
    bool is_active
  }
  RESTAURANTS {
    text id PK
    text slug UK
    text name
    bool is_active
  }
  BRANCHES {
    text id PK
    text restaurant_id FK
    text name
    text timezone
  }
  MEMBERSHIPS {
    text id PK
    text user_id FK
    text restaurant_id FK
    text branch_id FK "nullable: null = all branches"
    enum role
  }
  SESSIONS {
    text id PK
    text user_id FK
    text refresh_token_hash UK
    timestamp expires_at
    timestamp revoked_at "nullable"
  }
  AUDIT_LOGS {
    text id PK
    text restaurant_id FK "nullable: platform-level events"
    text actor_user_id FK "nullable"
    text action
    jsonb metadata
  }

  %% --- Phase 2, built ---
  TABLES {
    text id PK
    text restaurant_id FK
    text branch_id FK
    text name
    int capacity "nullable"
    text section "nullable"
    enum status "AVAILABLE .. COMPLETED"
    bool is_active
  }
  TABLE_TOKENS {
    text id PK
    text restaurant_id FK "denormalized, for direct RLS scoping"
    text table_id FK
    text token UK "high-entropy, embedded in the QR/NFC URL"
    bool is_active
    timestamp revoked_at "nullable"
  }

  %% --- Phase 3, built ---
  RESTAURANTS ||--o{ MENU_CATEGORIES : has
  MENU_CATEGORIES ||--o{ MENU_ITEMS : has
  MENU_ITEMS ||--o{ MENU_ITEM_VARIANTS : has
  MENU_ITEMS ||--o{ MENU_ADDONS : has
  MENU_CATEGORIES {
    text id PK
    text restaurant_id FK
    text name
    int sort_order
    bool is_active
  }
  MENU_ITEMS {
    text id PK
    text restaurant_id FK
    text category_id FK "restrict: can't delete a category under an item"
    text name
    int price_cents "smallest currency unit, e.g. paise"
    bool is_vegetarian
    text dietary_tags "array"
    bool is_available "sold out today, distinct from is_active"
    int tax_rate_basis_points "nullable"
    bool is_active
  }
  MENU_ITEM_VARIANTS {
    text id PK
    text restaurant_id FK
    text menu_item_id FK
    text name "e.g. Small/Medium/Large"
    int price_cents "absolute, not a delta"
    bool is_default
  }
  MENU_ADDONS {
    text id PK
    text restaurant_id FK
    text menu_item_id FK
    text name "e.g. Extra shot"
    int price_cents "extra cost, default 0"
  }

  %% --- Phase 4, built ---
  COUPONS {
    text id PK
    text restaurant_id FK
    text code "unique per restaurant, uppercase-normalized"
    enum discount_type "PERCENT | FIXED"
    int discount_value "PERCENT: basis points, FIXED: price_cents"
    int max_discount_cents "nullable, PERCENT cap"
    int min_order_amount_cents "nullable"
    enum scope "RESTAURANT | BRANCH | CATEGORY | ITEM"
    text scope_id "nullable, meaning depends on scope; not an FK"
    int usage_limit "nullable, recorded but NOT enforced -- see note below"
    bool is_active
  }
  RESTAURANTS ||--o{ COUPONS : "Phase 4"

  %% --- Planned, later phases ---
  BRANCHES ||--o{ ORDERS : "Phase 5"
  ORDERS ||--o{ ORDER_ITEMS : "Phase 5"
  ORDER_ITEMS ||--o{ ORDER_ITEM_ADDONS : "Phase 5"
  ORDERS ||--o{ PAYMENTS : "Phase 6"
  PAYMENTS ||--o{ REFUNDS : "Phase 6"
  COUPONS ||--o{ COUPON_REDEMPTIONS : "Phase 5 (needs an order to redeem against)"
  CUSTOMERS ||--o{ ORDERS : "Phase 8"
  CUSTOMERS ||--o{ CUSTOMER_SESSIONS : "Phase 5 (deferred alongside orders -- see note below)"
  TABLES ||--o{ STAFF_REQUESTS : "Phase 7"
  ORDERS ||--o{ REVIEWS : "Phase 10/11 (placeholder only)"
```

**Why `coupon_redemptions` and `customer_sessions` didn't ship with Phase
4's `coupons` table**, even though the original ERD sketch put them at the
same phase: both only mean something relative to a real order, and
`orders` doesn't exist until Phase 5. A redemption record with no order to
point at would just be a guess at what Phase 5's `orders` table will look
like, made from inside coupon code instead of the other way around -- the
same reasoning §4 gives for why menu (Phase 3) came before orders. The
practical consequence: a coupon's `usage_limit` is recorded on the row now
so the shape exists, but isn't enforced yet (nothing counts redemptions
against it), and the guest cart (below) doesn't persist anything server-side
between requests -- it's re-priced from scratch on every call. Both catch up
in Phase 5 alongside the order table they depend on.

Two schema decisions worth stating now because they shape every later
phase's tables:

- **Historical snapshots, not live references.** `order_items` (Phase 5)
  will store the item name, price, and variant/add-on choices *as they were
  at order time* — never a live join to `menu_items`. A later price or menu
  change must not silently rewrite a past order's total.
- **`restaurant_id` on every tenant-owned table, always non-nullable except
  `audit_logs`.** This is what makes the RLS approach in §5 possible without
  per-table special-casing.

---

## 5. Multi-tenant architecture **[Phase 1, 2, 3 & 4 — built]**

Shared database, shared schema, **two independent layers of enforcement**:

1. **Application layer (primary).** Every tenant-scoped read/write is
   derived from the caller's `Membership` row, resolved server-side
   (`src/lib/tenant/context.ts`). A client can never supply a
   `restaurantId` that changes which tenant's data a query touches — a path
   segment or cookie may *name* a restaurant, but access to it is only ever
   granted by an existing `Membership`.
2. **Database layer (defense-in-depth).** Postgres Row-Level Security,
   `FORCE`d so even the owning role can't bypass it, on every
   tenant-owned table. A session-local `app.current_restaurant_id` is set
   per request/transaction; policies reject any row that doesn't match it.
   This was validated during Phase 1 build-out by a real bug: an insert that
   forgot to set that context was rejected by Postgres with
   `insufficient_privilege` rather than silently succeeding — which is
   exactly the failure mode this layer exists to catch.

One deliberate carve-out: a `memberships` row is also visible to the user it
belongs to (`user_id = current_setting('app.current_user_id')`),
independent of `restaurant_id`. Without it, "which restaurant(s) am I a
member of" — the very first query login needs — has no `restaurant_id` to
scope by yet. This is the same pattern most RLS-based multi-tenant systems
(e.g. Supabase) use for that bootstrap step; it only ever exposes a user's
own rows, never another tenant's.

An explicit `bypassRls` flag exists for the small set of trusted
server-only flows that legitimately span tenants: today, only
new-restaurant registration (there's no existing membership to scope a
brand-new tenant to) and audit-log writes (whose `restaurantId`, when
present, was already resolved by already-authorized code, and which must
also accept legitimately tenant-less events like a failed login for an
unknown email). It is never derived from client input.

Phase 2 extended this same pattern to `tables` and `table_tokens` with no
new mechanism needed: both carry `restaurant_id` directly (`table_tokens`'s
is denormalized from its table specifically so it can be scoped the same
way as everything else), so the identical policy shape applies. This is the
payoff of the "every tenant-owned table carries `restaurant_id`" rule
stated in §4 — adding a new tenant-owned entity is a schema addition plus
one more copy of the same policy, not a new design decision. Phase 3
repeated this exact move for all four menu tables
(`menu_categories`/`menu_items`/`menu_item_variants`/`menu_addons`) with,
again, zero new policy design. Phase 4's `coupons` table did the same
again — one more direct copy of the tenant-isolation policy.

Phase 4 needed one genuinely new carve-out, though, for a problem the
existing two didn't cover: a guest scanning a QR code presents a table
token without any `restaurant_id` to scope by at all — not even the "own
row" shape memberships uses, since there's no session or user identity
either. `table_tokens`'s policy gained a second carve-out alongside the
tenant-isolation clause: a row is also visible if it matches a
session-local `app.lookup_token` setting, set (in
`src/lib/guest/resolve.ts`) only to the exact token a guest presented, only
for that one lookup, and deliberately absent from the policy's `WITH
CHECK` — so it can grant a read but can never be used to write. Once that
lookup returns a `restaurant_id`, everything downstream (the table itself,
the branch, the menu, coupons) goes through the ordinary
`restaurant_id`-scoped path with no further carve-outs, the same as any
authenticated request. See `drizzle/0008_rls_coupons_and_token_lookup.sql`
and the "table-token lookup RLS carve-out" test in
`tests/integration/guest-order.test.ts`, which asserts this the same way
Phase 1's tenant-isolation test does: a query with no `WHERE` clause at all
must still return only the one row the carve-out is supposed to expose.

---

## 6. Authentication model **[Phase 1 — built]**

- Passwords: `bcrypt`, 12 rounds.
- Access token: short-lived (15 min default) JWT, **deliberately minimal
  claims** — subject (user id) only. Role and tenant membership are
  re-resolved from the database on *every* request rather than trusted from
  the token, so a revoked membership or deactivated account takes effect
  immediately instead of waiting out a token's TTL.
- Refresh token: long-lived (14 days default) JWT, plus a matching `Session`
  row storing only a hash of it. This is what makes revocation real —
  logout, or an admin deactivating a user, invalidates the DB row
  immediately regardless of the token's own expiry.
- Refresh rotation: each use issues a new refresh token and revokes the one
  just used. A replayed (stolen, already-used) refresh token is rejected —
  covered by an automated test.
- Both tokens live in httpOnly, `SameSite=Lax` cookies — never
  `localStorage`, never returned in a JSON body.
- Login responses are identical (error type, timing-comparable) whether the
  email exists or not, to resist account enumeration.

### Table tokens, QR codes, and role authorization **[Phase 2 — built]**

- Each table's ordering link uses an opaque, server-generated token (24
  random bytes, base64url) — never the table's own database id, which would
  let anyone increment/guess their way across a restaurant's tables.
- Tokens live in their own table (`table_tokens`) rather than a column on
  `tables`, specifically so a lost or compromised printed QR code can be
  **rotated**: the old token is marked revoked (and immediately stops
  resolving) while the table itself, its name, and its history are
  untouched. Rotation is restricted to `RESTAURANT_OWNER`/`MANAGER` — it's a
  "something went wrong with the printed code" action, not routine floor
  work.
- QR codes are rendered server-side (the `qrcode` package) as PNG data URLs
  on demand — nothing is pre-rendered or cached to disk, so a rotated token
  is reflected immediately with no invalidation step needed.
- Role authorization reuses the same `Membership.role` resolved fresh from
  the database on every request (§6) — there is no separate "permissions"
  table yet; `MANAGEMENT_ROLES` (`RESTAURANT_OWNER`, `MANAGER`) and
  `FLOOR_ROLES` (adds `RECEPTION`) are named groupings checked by a single
  `requireRole` call at the top of each route, kept deliberately visible at
  the call site rather than folded into the service layer.

### Menu structure and money handling **[Phase 3 — built]**

- Money is stored as an integer count of the smallest currency unit
  (`price_cents`, used as the generic term regardless of currency — paise
  for the INR default) specifically so price arithmetic never hits
  floating-point rounding error. Tax is stored the same way, as basis
  points (500 = 5.00%) rather than a decimal, for the same reason.
- The menu belongs to the restaurant, not to an individual branch — the
  brief's admin nav lists one "Menu" section, not per-branch menus, and a
  per-branch availability override is a natural later addition on top of
  this rather than a reason to fork the schema now.
- **Variants vs. add-ons — a deliberate simplification** of the brief's
  more general "required options / optional options" language: a menu
  item's variants form *one* required, single-select group (e.g. Size:
  Small/Medium/Large — `isDefault` marks the pre-selected one, and creating
  or updating a variant as the default automatically un-defaults any other
  variant on that item). Add-ons are independent optional, multi-select
  extras (e.g. Extra shot), each simply included or not. Every example in
  the brief — coffee sizes, pizza sizes, extra cheese/jalapeno/mushroom —
  fits this shape exactly. A second required group (e.g. both Size **and**
  Crust) would need a variant-*group* concept this phase doesn't add, since
  nothing in scope needs it yet; adding one later is a new table
  (`menu_variant_groups`) sitting between item and variant, not a rework of
  what's here.
- **No FK from any future order table to menu rows.** Phase 5's
  `order_items` will store a snapshot (name, price, chosen variant/add-on
  names and prices) at order time, never a live reference — restated from
  §4 because it's what makes Phase 3's hard deletes safe: deleting a menu
  item, variant, or add-on today, or after orders exist, can never corrupt
  or silently change the total of a past order.
- A category can't be deleted while it still has items (`ON DELETE
  RESTRICT` at the DB layer, checked explicitly at the app layer first for
  a clean error message) — forces an explicit move-or-delete-items-first
  decision rather than orphaning or cascading away a whole category's menu
  by accident.

---

## 7. Customer journey **[Phase 4 built: QR entry → menu → cart → coupons; Phase 5-7: checkout, payment, tracking]**

```
QR/NFC scan → /order/{slug}/{tableToken}                          ✅ Phase 4
  → table & branch identified from a signed token, never a raw internal ID   ✅
  → digital menu (dynamic, DB-driven)                                        ✅
  → item customization (variants, add-ons, required/optional, notes)        ✅
  → cart (server recomputes every price)                                     ✅
  → coupon (validated server-side against restaurant/branch/category/item scope) ✅
  → checkout (guest by default; optional name/phone/email, never forced)     Phase 5
  → payment (Razorpay; see §10)                                              Phase 6
  → order confirmation → real-time tracking → thank-you → review placeholder Phase 5/7
```

The cart step doesn't persist anything server-side between requests — every
`POST /api/order/{slug}/cart` call re-derives prices, tax, and any coupon
discount from the live menu/coupon tables and returns a fresh total; nothing
is written until an actual order exists in Phase 5. See
`src/lib/guest/cart.ts` and the coupon-scope note above the ERD for why.

## 8. Restaurant staff journey **[Phase 1-4 built: login, dashboard, tables, menu, coupons; Phase 5+: orders, etc.]**

```
Login → tenant resolved from Membership → role-scoped dashboard:
  OWNER/MANAGER: everything below
  RECEPTION: orders, tables, customer requests
  KITCHEN: orders, preparation status only
  STAFF: assigned operational actions only
→ Live order dashboard (new orders push in, no refresh)
→ Status transitions (§9) with staff attribution + timestamp
→ Table management, menu management, coupons, analytics, staff, settings
```

---

## 9. Order state machine **[Planned — Phase 5]**

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> PAID
  PAID --> CONFIRMED
  CONFIRMED --> PREPARING
  PREPARING --> READY
  READY --> SERVED
  SERVED --> COMPLETED
  PENDING --> CANCELLED
  PAID --> REFUNDED
  COMPLETED --> [*]
```

Every transition is timestamped and attributed to the staff member (or
system, for payment-driven transitions) that made it — feeding both the
order-history view and the audit log.

## 10. Payment architecture **[Phase 6 — built]**

```
Checkout → server creates a Razorpay order (amount computed server-side,
           never from the client) → client completes payment with Razorpay →
           Razorpay webhook → server verifies the HMAC signature → order
           marked PAID only after verification succeeds → restaurant
           dashboard receives the confirmed order
```

Non-negotiables carried over from the brief, restated as constraints on the
implementation rather than aspirations: webhook signature verification is
mandatory before any state change; webhook handling is idempotent (a
Razorpay `payment_id` can only mark one order paid, ever, even if the
webhook fires twice); a client-reported "payment succeeded" message alone
never changes order state — only a verified webhook or a verified
server-side status check does.

**As built**, three independent checks gate marking an order paid, and all
three must pass: (1) the HMAC signature is authentic; (2) the server
independently fetches the payment from Razorpay and confirms it is
*captured* — authenticity is not capture; (3) the captured amount equals the
order total we recorded. Idempotency is layered rather than relying on one
mechanism: a unique index on `webhook_events(provider, provider_event_id)`
rejects replays, `markOrderPaid()` is a no-op on an already-paid order, and
`payments.provider_payment_id` is globally unique. Any one would usually
suffice; together a duplicate delivery cannot double-pay even under a race.

The webhook route reads and verifies the **raw request body before parsing**
— re-serialized JSON can reorder keys or change whitespace and would produce
a different digest. It answers 200 to deliveries it cannot act on (unknown
event types, payments from another environment sharing the account) since
those will never succeed on retry, 401 only to an invalid signature, and 500
to genuine server errors so those *are* retried.

Secrets are confined to `src/lib/payments/razorpay.ts`. Only
`RAZORPAY_KEY_ID` — publishable by design — is ever sent to a browser, via a
function named `publishableKeyId()` so anything exposing it has to say so
out loud. Signature comparison is constant-time (`timingSafeEqual`), since
`===` on an HMAC leaks how many leading bytes matched.

## 11. Real-time architecture

**Choice: Postgres `LISTEN/NOTIFY` feeding a small WebSocket gateway**,
rather than Socket.IO-with-Redis or a third-party realtime service, for
Phase 1-8 scale (single-region, one Postgres primary). Order/status/table
writes already happen in Postgres transactions; `NOTIFY` on commit is one
extra statement in an existing transaction rather than a second system to
keep consistent with the database. The gateway is a distinct process from
day one (not embedded in a Next.js request handler, which can't hold a
persistent connection well), so it can be scaled or swapped independently.

**Upgrade trigger:** if the deployment ever goes multi-region or the
Postgres primary's `NOTIFY` throughput becomes a bottleneck, swap the
gateway's transport for Redis pub/sub — the gateway's external WebSocket
contract doesn't change, only what feeds it internally.

## 12. AI architecture **[Built — Phase 9]**

Two layers, both strictly read-only and tenant-scoped:

**1. Deterministic intelligence (`src/lib/ai/*`) — no language model.**
Forecasts (`forecast.ts`, `service.ts`), menu insights (`menuInsights.ts`),
customer segmentation/churn/CLV (`customerInsights.ts`), anomaly detection
(`anomalies.ts`) and an honest "not connected" inventory stub
(`inventory.ts`). Everything is rules or simple statistics (weekday averages
with a damped trend, z-scores, rate comparisons), returns its method and
evidence, and refuses (`insufficient_data`) rather than inventing a number.
The Insights page is built from this layer alone, so it works with no AI key.

**2. Assistant (`tools.ts`, `assistant.ts`, `llm.ts`).** The model only ever
calls a fixed registry of server-defined, read-only tools —
`get_sales_data`, `get_order_data`, `get_menu_performance`,
`get_customer_metrics`, `get_coupon_metrics`, `get_table_metrics`, plus
`compare_revenue_periods`, `get_forecast`, `get_anomalies`,
`get_inventory_status`. On **every** call (not once per chat) `runTool`:
checks the caller is owner/manager, validates input against a `.strict()` zod
schema (so a model naming a `restaurantId` is *rejected*, not ignored), and
runs with the restaurant taken from the authenticated session, through the
same RLS-scoped queries as the rest of the app. There is no raw SQL tool, no
table names, no write tool. Tool results contain no customer names, phones or
emails. Errors go back to the model as tool errors; unexpected failures are
reported generically. A hard round limit stops runaway loops.

`LlmClient` is an interface: `createAnthropicClient` calls the Anthropic
Messages API over `fetch` when `ANTHROPIC_API_KEY` is set; otherwise (or if the
provider is down) `answerWithRules` answers the common questions from the
*same tools* with templated text. Tests drive the real tool-calling loop with
a scripted fake client.

Any future write-capable action (changing a price, creating a coupon,
sending a campaign) must be a distinct, explicitly authorised tool added
later — a deliberately separate decision each time. Anomalies are surfaced as
"needs review" with sample sizes and ordinary explanations, never as an
accusation or automated action.

---

## 13. Folder structure

```
src/
  app/
    (auth)/{login,register}/          — public
    (dashboard)/dashboard/            — protected
      tables/                          — Phase 2, built
      menu/                            — Phase 3, built
      coupons/                         — Phase 4, built
      (Phase 5+: orders/, customers/, analytics/, staff/, settings/)
    api/
      auth/{register,login,logout,session,refresh}/
      branches/, tables/{[tableId]/{qr,rotate-token}}/   — Phase 2, built
      menu/categories/, menu/items/{[itemId]/{variants,addons}}/  — Phase 3, built
      coupons/{[couponId]}/             — Phase 4, built
      order/{[slug]/{[tableToken],menu,cart}}/  — Phase 4, built: public guest ordering
      (Phase 5+: orders/, payments/, ai/)
    order/{slug}/{tableToken}/        — Phase 4, built: public guest ordering page
  components/
    tables/TablesManager.tsx          — Phase 2, built
    menu/MenuManager.tsx              — Phase 3, built
    coupons/CouponsManager.tsx        — Phase 4, built
    order/GuestOrderApp.tsx           — Phase 4, built
    (shared: AuthShell, Field, LogoutButton, DashboardNav)
  db/
    schema.ts                         — Drizzle schema, source of truth
    client.ts                         — pool + drizzle instance + withRlsContext
  lib/
    auth/, tenant/ (incl. roles.ts), audit/, validation/, rateLimit.ts, http.ts
    branches/, tables/ (service, tokens, qr)   — Phase 2, built
    menu/ (categories, items, variants, addons)   — Phase 3, built
    coupons/ (service: CRUD + evaluateCoupon)     — Phase 4, built
    guest/ (resolve, menu, cart)                  — Phase 4, built
    (Phase 5+: orders/, payments/, realtime/, ai/)
  middleware.ts                       — UX redirect layer only, not the authz boundary
drizzle/                              — SQL migrations, including RLS policies
tests/{unit,integration}/
```

## 14. Development roadmap

Phase 0 (this document) → **Phase 1 — done**: setup, DB, auth, multi-tenancy,
base UI → **Phase 2 — done**: branches, tables, secure table tokens, QR
generation, role-gated management → **Phase 3 — done**: menu categories,
items, variants, add-ons → **Phase 4 — done**: guest ordering (QR token
resolution, public menu, item customization, server-priced cart, coupons)
→ **Phase 5 — done**: orders + realtime + staff dashboard (plus
`coupon_redemptions`; `customer_sessions` still deferred to Phase 8) →
**Phase 6 — done**: payments → **Phase 7 — done**: staff requests
(`staff_requests`, own PENDING→ACKNOWLEDGED→RESOLVED lifecycle, RLS-scoped,
live via the existing SSE bus) + table states (ORDERING on menu open,
BILL_REQUESTED on bill request) → **Phase 8 — done**: `customers`
(phone-keyed, RLS-scoped, spend computed not stored) + analytics from live
queries → **Phase 9 — done**: AI layer (deterministic insights + read-only
tool-calling assistant, §12) → **Phase 10 — done**: hardening, route/RLS
security tests, load test, deployment + backup runbook (see SECURITY.md,
DEPLOYMENT.md) →
**Phase 11 — done**: post-order thank-you page and a signed, validated,
per-restaurant external review redirect (README "Review flow"). All roadmap
phases are built; remaining work is go-live validation.

## 15. Security model

Implemented in Phase 1: bcrypt password hashing; short-lived access +
revocable refresh tokens; tenant isolation enforced at both the application
and database layer (§5); per-endpoint rate limiting on auth routes; Zod
input validation on every API route; audit logging of auth events
(including *failed* logins, not just successful ones); parameterized
queries throughout (Drizzle) — no string-built SQL anywhere in the codebase;
secrets only ever read from environment variables, never hard-coded or sent
to the client.

Added in Phase 2: role-based authorization (`requireRole`) enforced on every
branch/table write route, verified both by directly unit-testing the check
and by a live end-to-end test against a running server with a real
`KITCHEN`-role account (403 on writes, 200 on reads); high-entropy,
non-guessable table tokens generated server-side rather than derived from
any predictable value; RLS extended to the two new tenant-owned tables with
no policy design changes needed (§5).

Added in Phase 3: the same `requireRole`/RLS pattern extended to four more
tenant-owned tables with zero new design work, re-verified live with a
`RECEPTION`-role account (403 on menu writes, 200 on reads, 201 still
allowed on table creation — proving the two role groupings don't bleed into
each other); every menu money field validated server-side as a bounded
non-negative integer, never trusting a client-sent float; a category can't
be deleted out from under its items (checked at the app layer with a clear
error, backstopped by `ON DELETE RESTRICT` at the DB layer).

Called out explicitly for later phases: the in-memory rate limiter must
move to a shared store (Redis) before any multi-instance deployment; CSRF
protection needs revisiting once any non-JSON, cookie-authenticated
form-post endpoint is added (today's API routes are same-origin JSON only,
which limits classic CSRF exposure, but this should be re-examined per
endpoint as the surface grows); webhook signature verification (§10) and
payment secret isolation are hard requirements the moment Phase 6 starts,
not soft goals.

## 16. Major technical risks

- **RLS/application-layer drift.** The two enforcement layers (§5) must stay
  in sync — every new tenant-owned table needs both a `restaurant_id`
  column and a policy, or the DB-layer defense silently doesn't cover it.
  Mitigation: the tenant-isolation test suite asserts DB-layer behavior
  directly (including "no `WHERE` clause at all") specifically so a missing
  policy fails a test, not just a code review.
- **Payment correctness under retries/duplicates.** Idempotent webhook
  handling is easy to get subtly wrong under concurrent delivery; Phase 6
  needs its own dedicated test suite for duplicate/out-of-order webhooks
  before it ships.
- **Real-time delivery guarantees.** `LISTEN/NOTIFY` does not persist missed
  notifications for a disconnected client; Phase 5's client needs an
  explicit reconciliation fetch on reconnect, not just a live subscription.
- **AI hallucination on real business metrics.** Mitigated architecturally
  (§12) by making every AI-surfaced number come from a tool call against
  real data, never from the model's own generation — but the tool responses
  themselves are typed server code (inputs are strictly validated on every call);
  the remaining risk is the model mis-phrasing correct numbers, which is why
  answers are short and numeric and the Insights page shows the raw figures too.

## 17. What was built first, and why

Identity, tenant structure, and RBAC membership came before anything else
because *every other table in the system* carries a `restaurant_id` that
only means something once tenant isolation is proven correct. Building
menu or order tables first would have meant re-deriving the tenant model
under them later — exactly the "single-restaurant architecture converted
later" anti-pattern the brief calls out. Base UI (login/register/dashboard
shell) came alongside it because auth without any way to observe its effect
is hard to sanity-check by hand, and because the dashboard shell is where
every later phase's screens attach.

Menu (Phase 3) deliberately came before orders (Phase 5) rather than
alongside them, even though the brief lists them as adjacent concerns: an
order's line items are a *snapshot* of a menu item at the moment it's
ordered (§4), so the snapshot shape can't be pinned down correctly until
the thing being snapshotted — price, variants, add-ons, tax — already
exists and is stable. Building both at once would have meant guessing at
the menu's shape from inside the order code instead of the other way
around.

Guest ordering (Phase 4) came next, ahead of orders themselves, for a
similar reason in the other direction: everything a guest does before
checkout — resolving a table, browsing the menu, pricing a cart, applying a
coupon — reads data that already existed after Phase 2/3 and writes
nothing durable. That made it possible to build and fully test the entire
guest-facing surface (including the token-lookup RLS carve-out, the most
delicate piece of it) without any dependency on an `orders` table that
doesn't exist yet. The two pieces of Phase 4 that *would* need one —
`coupon_redemptions` and `customer_sessions` — were deliberately left for
Phase 5, rather than built against a guessed-at order shape (see the ERD
note in §4). The guest cart is consequently stateless by design, not by
oversight: `POST /api/order/{slug}/cart` recomputes a full price from
scratch on every call instead of reading back something saved from a
previous one.
