# Restaurant Platform — Phase 1 + 2 + 3 + 4 + 5 + 6

Multi-tenant restaurant ordering & operations platform.

- **Phase 1:** project setup, the database, authentication, multi-tenancy,
  base dashboard shell.
- **Phase 2:** restaurant administration — branches, tables, secure table
  tokens, and downloadable QR codes for guest ordering.
- **Phase 3:** menu management — categories, items, variants, and add-ons.
- **Phase 4:** guest ordering — QR/NFC table-token resolution, the public
  digital menu, item customization, a server-priced cart, and coupons.
- **Phase 5:** orders — guest checkout, menu snapshotting, the order state
  machine, a real-time staff order dashboard, guest order tracking,
  order-driven table statuses, and enforced coupon usage limits.

- **Phase 6:** payments — Razorpay integration, HMAC signature verification,
  idempotent webhooks, and refunds.
- **Phase 7:** staff requests — guests can "call staff", ask for water or
  request the bill from the menu or tracking page; staff see them live on
  the Orders page. Table states are wired to the guest journey (opening a
  menu marks an idle table ORDERING, a bill request marks it BILL_REQUESTED).
- **Phase 8:** customers + analytics — repeat-customer records keyed by phone,
  order history and spend per customer, and a management analytics dashboard
  (revenue, AOV, top/slowest items, category revenue, coupon usage, peak hours,
  table performance, repeat rate) with Today / Yesterday / Last 7 / Last 30 /
  Custom date filters, all from real queries in the restaurant's timezone.
- **Phase 9:** AI layer — an Insights page (sales/hourly/item forecasts, items
  declining, promotion candidates, bought-together pairs, customer segments and
  churn risk, anomalies flagged for human review, inventory honestly "not
  connected") and a read-only "Ask about your restaurant" assistant that can
  only use vetted, tenant-scoped data tools.

See `ARCHITECTURE.md` for the full roadmap. **Payments degrade gracefully:**
with no Razorpay credentials configured the app runs normally and falls back
to the Phase 5 pay-at-the-table flow rather than showing a button that fails.

## Continuing this project (read this first if you're new to it)

This was built from a detailed product brief for a full multi-tenant
restaurant ordering + operations SaaS (QR/NFC table ordering, admin
dashboard, real-time orders, Razorpay payments, an AI analytics layer —
see `ARCHITECTURE.md` §1 for the full product vision). Development is
**strictly phase-gated**: each phase is built completely, tested for real
(against a live Postgres database, not mocks — see Testing below), and
verified against a running server before the next phase starts. Don't
start Phase 7 work until Phase 6 is fully working and tested, and so on.

**What you have:** this README (setup + how to run/test), `ARCHITECTURE.md`
(full system design — ERD, API design, auth model, multi-tenancy, order
state machine, payment/real-time/AI architecture, the complete phase
roadmap, and every deviation from the original brief explained), and the
full source in this repo. You do **not** have real secrets (`.env`/
`.env.test` aren't included — see Environment variables below) or a
running database — those need to be set up fresh whenever this moves to a
new machine or a new person.

**Current status:** Phases 1-6 done — auth/multi-tenancy, branches/tables/
QR codes, menu management, guest ordering, orders (checkout, snapshotting,
state machine, real-time staff dashboard, guest tracking), and payments
(Razorpay, verified webhooks, refunds).
**All 367 tests pass against a real Postgres test database**, the
production build is clean, and every phase has been verified live against a
running server (see `ARCHITECTURE.md` §17 for what was built in what order
and why).

Phase 4's tests had never actually been run when it was handed over; they
were run at the start of Phase 5 and all pass. Doing so surfaced one real
type error that broke the build (`CouponsManager` declared `startsAt`/
`endsAt` as `string | null`, but coupons reach that component both as real
`Date` objects via RSC props *and* as ISO strings from JSON fetches) — now
fixed. Worth remembering as a pattern: any list rendered from both a server
component and a client-side refetch has two shapes, not one.

**Status:** all eleven roadmap phases are built. What remains is not new
features but go-live work: an independent penetration test, one real Razorpay
test-mode payment, a real NFC tap and Docker build check, and wiring your
external review app (below). See `SECURITY.md` and `DEPLOYMENT.md`.

**Payments caveat worth knowing before extending Phase 6:** every payment
path is tested and was verified live against a running server, but with
*simulated* Razorpay webhooks signed using the real HMAC scheme — not
against Razorpay's sandbox, since this environment has no outbound network
access to `api.razorpay.com`. The signature verification, idempotency,
amount-mismatch rejection and refund bookkeeping are all genuinely
exercised; what has NOT been exercised end-to-end is Razorpay's live API
responses (`createRazorpayOrder`, `fetchRazorpayPayment`,
`createRazorpayRefund`). Run one real test-mode payment through the
sandbox before going anywhere near production.

Also still deferred, and still deliberately: `customer_sessions` (the last
unbuilt piece of the Phase 4 ERD sketch) and a restaurant-level "accepting
orders" toggle.

**Conventions to match when extending this** (all established in Phases
1-6, not written down anywhere else but the code itself, so worth stating
explicitly): every tenant-owned table gets a non-nullable `restaurant_id`
column and an RLS policy copied from an existing one (`drizzle/0001`,
`0004`, `0006`, `0008`, `0010`, `0012`); every service function takes a server-derived
`restaurantId` and routes DB access through `withRlsContext`, never the
bare `db` export, and never nests a second `withRlsContext` call inside
another one's callback — do any lookups it depends on before opening the
transaction, the way `src/lib/guest/cart.ts` resolves a coupon before its
main transaction rather than inside it; every write route goes through
`requireTenantContext` with an explicit role list and writes an audit log
entry; every new service function gets a same-phase integration test
against the real test database, including at least one test that tries to
defeat tenant isolation. Copying the shape of `src/lib/menu/` and
`src/app/api/menu/` is the fastest way to see the pattern end-to-end for an
authenticated admin feature; copying `src/lib/guest/` and
`src/app/api/order/` is the fastest way to see the pattern for a public,
unauthenticated one.

## What you can do today

- Register a restaurant (creates an owner account + a "Main Branch")
- Add more branches
- Create tables per branch (name, capacity, section), each with a secure,
  high-entropy ordering token — never a raw database id
- Generate and download a QR code per table pointing at its ordering URL
- Rotate a table's QR code (invalidates the old one immediately)
- Manually set a table's floor status (`AVAILABLE`, `OCCUPIED`, etc. — real
  automatic transitions arrive with orders in Phase 5)
- Organize a menu into categories, and add items with price, description,
  vegetarian/dietary tags, prep time, popularity, and availability
- Give an item variants (a required single-select group, e.g. Size:
  Small/Medium/Large) and add-ons (independent optional extras, e.g. Extra
  shot) — see `ARCHITECTURE.md` for why this shape was chosen over a more
  general "arbitrary option groups" model
- Toggle an item "sold out today" (`isAvailable`) separately from hiding it
  entirely from the admin menu (`isActive`)
- Create coupons scoped to the whole restaurant, one branch, one menu
  category, or one item, as a percent or fixed amount off, with an
  optional minimum order amount and (for percent coupons) a maximum
  discount cap
- Scan a table's QR code to open its public ordering page
  (`/order/{slug}/{tableToken}`), browse the live menu, customize an item
  with its variants/add-ons, build a cart, apply a coupon code, and **place
  a real order** — with optional name/phone, never a forced account
- Follow that order live at `/order/track/{trackingToken}`, a page reachable
  only with the high-entropy token handed out at checkout
- Work orders on a **live staff dashboard** (`/dashboard/orders`) where new
  orders and status changes appear automatically over SSE, with no refresh
- Move an order through `PENDING -> PAID -> CONFIRMED -> PREPARING -> READY
  -> SERVED -> COMPLETED` (plus `CANCELLED`/`REFUNDED`), with every
  transition validated, role-checked, timestamped and attributed
- Watch table statuses update themselves as orders progress, and free
  automatically once an order completes or is cancelled
- **Pay online with Razorpay** from the tracking page, or pay at the table —
  an order is only ever marked paid after the server verifies the payment
  signature *and* independently confirms with Razorpay that it was captured
  for the right amount
- Issue full or partial **refunds** from the dashboard (management only)
- Coupon `usageLimit` is now genuinely enforced — counted and inserted
  inside the order's own transaction, so two simultaneous checkouts can't
  both slip past a limit of one
- Role-gated actions: `RESTAURANT_OWNER`/`MANAGER` manage branches, menu,
  and coupons; those plus `RECEPTION` manage tables; every role can read

## Stack

- **Next.js 14** (App Router) + **TypeScript**, Tailwind CSS
- **PostgreSQL** via **Drizzle ORM** (`drizzle-orm` + `pg`) — chosen over
  Prisma for this project: pure TypeScript with no native query-engine
  binary to fetch/manage, plain-SQL migrations that are easy to review for
  security-sensitive schema changes (see `drizzle/*.sql`)
- **qrcode** for generating table QR codes as PNG data URLs, no native deps
- **jose** for JWT signing/verification, **bcryptjs** for password hashing
- **Postgres Row-Level Security** as defense-in-depth under the
  application-layer tenant scoping (see `drizzle/0001_row_level_security.sql`,
  `drizzle/0002_rls_own_membership_bootstrap.sql`, and
  `drizzle/0008_rls_coupons_and_token_lookup.sql` for the Phase 4
  guest-ordering token-lookup carve-out)
- **Vitest** for tests, run against a real Postgres test database (no mocked
  ORM/DB layer)

## Prerequisites

- Node.js 20+
- A PostgreSQL 14+ server

## Setup

```bash
npm install
cp .env.example .env        # then fill in real secrets — see below
```

Create the database and a least-privilege application role (do **not** run
the app as the Postgres superuser):

```sql
CREATE DATABASE restaurant_platform;
CREATE USER app_user WITH PASSWORD 'change-me';
GRANT ALL PRIVILEGES ON DATABASE restaurant_platform TO app_user;
\c restaurant_platform
GRANT ALL ON SCHEMA public TO app_user;
```

Point `DATABASE_URL` in `.env` at that database/role, then run migrations:

```bash
npm run db:migrate
```

Start the app:

```bash
npm run dev
# or: npm run build && npm run start
```

Visit `/register` to create the first restaurant + owner account.

## Environment variables

See `.env.example` for the full list. The important ones:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string for the `app_user` role |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Independent signing secrets — generate with `openssl rand -base64 48`. **Never reuse the example values in any real deployment.** |
| `JWT_ACCESS_TTL_SECONDS` / `JWT_REFRESH_TTL_SECONDS` | Token lifetimes (defaults: 15 min / 14 days) |

## Testing

Tests run against a **real** second Postgres database, not a mock — including
integration tests that verify Row-Level Security actually blocks cross-tenant
reads at the database layer, independent of the application code.

```sql
CREATE DATABASE restaurant_platform_test;
GRANT ALL PRIVILEGES ON DATABASE restaurant_platform_test TO app_user;
```

```bash
cp .env.example .env.test   # point DATABASE_URL at restaurant_platform_test
npm test
```

`vitest.config.ts` runs migrations against the test database automatically
before the suite (`tests/global-setup.ts`) and truncates all tables between
tests (`tests/helpers/db.ts`) — the helper refuses to run against anything
whose connection string doesn't contain `restaurant_platform_test`, as a
guard against accidentally wiping a real database.

**Coverage from Phases 1-3:** password hashing, JWT sign/verify (including
secret isolation and malformed-token rejection), rate limiting, registration
(including duplicate-email and slug-collision handling), login (including
account deactivation and the enumeration-resistant error path), full session
lifecycle (issue / verify / rotate-once / revoke, including refresh-token
replay rejection), multi-tenant isolation at **both** the application
layer and the database layer (RLS enforcement even when a query has no
`WHERE` clause at all, the membership bootstrap carve-out, fail-closed
behavior with no context, and the explicit bypass path), branch management
(per-restaurant name uniqueness, cross-tenant access denial), table
management (secure token issuance, per-branch name uniqueness, branch/
restaurant mismatch rejection, token rotation invalidating the prior token),
menu management (category/item/variant/add-on CRUD, per-restaurant item name
uniqueness across categories, the category-deletion-blocked-while-it-has-
items guard, cascade deletion of variants/add-ons with their parent item,
the "only one default variant per item" invariant), and the role-check
helper used by every Phase 2-3 route. Role-based authorization was also
verified live against a running server — a `KITCHEN`-role account gets
`403` on table/branch writes and `200` on reads, and a `RECEPTION`-role
account gets `403` on menu writes but `201` on table creation, matching the
same `requireRole` check the tests exercise directly.

**Coverage added in Phase 4:** table-token resolution (valid slug+token,
unknown token, a token whose restaurant doesn't match the URL's slug, a
revoked/rotated token, a deactivated table, a deactivated restaurant — each
returning the same generic "link is no longer valid" error, on purpose);
the table-token RLS carve-out itself, verified the same way Phase 1's
tenant-isolation test verifies the memberships carve-out: a query with no
`WHERE` clause at all must still surface only the one row matching the
session-local lookup token, never a listing of any tenant's tokens; the
public menu read (only `isActive` categories/items and their `isActive`
variants/add-ons, a sold-out item still showing rather than disappearing,
and a category dropping out entirely once it has no active items left);
cart pricing (variant + add-on selection producing the right unit price and
line subtotal, per-item tax computed correctly, a sold-out item rejected, a
missing required variant rejected, an add-on that doesn't belong to the
selected item rejected, and the table token being re-validated on every
pricing call rather than trusted from an earlier request); coupon admin CRUD
(case-insensitive code uniqueness per restaurant, a scopeId cross-checked
against the right table for its scope, clearing scopeId when switching back
to RESTAURANT scope); and the coupon discount evaluation logic in isolation
(percent-with-cap, fixed-never-exceeds-cart, minimum order amount,
category/item/branch scoping each excluding what they don't apply to). 34
new tests, 104 total across all phases. Role-based authorization for the
new coupon routes reuses the same `requireTenantContext` +
`MANAGEMENT_ROLES` guard already exercised directly in
`tests/unit/roles.test.ts`, so it wasn't re-tested per route.

**Phase 5 adds 40 tests (144 total).** 16 unit tests cover the order state
machine exhaustively — every legal and illegal transition, the role matrix
(kitchen may mark `PREPARING` but never `REFUNDED`), terminal states, and
the order->table status mapping — with a guard asserting every enum value
has a transition entry, so adding a status without wiring it up fails the
suite. 24 integration tests cover order creation and server-computed
totals, per-restaurant order numbering, **menu snapshotting** (an order
survives its menu item being repriced, renamed, and hard-deleted),
atomic `usageLimit` enforcement including that a rejected checkout leaves no
partial order behind, status transitions with attribution and `completedAt`
stamping, guest tracking by token, and order tenant isolation at both the
application and RLS layers.

Phase 4's previously-unrun tests were also run and pass; the one real defect
they surfaced is described under Current status above.

**Phase 6 adds 25 tests (169 total).** 13 unit tests cover HMAC verification
as an adversary would probe it: signatures forged with a guessed secret, a
genuine signature replayed against a *different* order or payment id, empty
and malformed signatures, a webhook body altered after signing, the
byte-exactness that forces raw-body verification, and using the API key
secret where the webhook secret belongs. 12 integration tests cover the
webhook lifecycle — capture marks an order paid; a replayed event id is a
no-op; the same payment under two different event ids still produces exactly
one `PAID` event; **a cryptographically valid capture for the wrong amount
is refused**; a failed payment is recorded without cancelling the order;
unknown provider orders and unhandled event types are acknowledged rather
than retried forever — plus refund bookkeeping (full closes the payment,
partial leaves it authorized) and payment tenant isolation under RLS.

## Typography / sandbox network note

The design pairs a serif display face (Fraunces) with a sans body face
(Inter) via `next/font/google`, which needs outbound access to Google Fonts
**at build time**. In network-restricted environments, `src/app/layout.tsx`
falls back to system-font stacks defined in `tailwind.config.ts`. On a normal
machine/deployment with internet access, swap `layout.tsx` back to load the
two fonts via `next/font/google` — everything else (colors, spacing, the
`font-display` / `font-sans` Tailwind classes already used throughout)
is already wired for it.

## Known limitations (by design, for this phase)

- No self-serve way to join an *existing* restaurant as staff — that's an
  invite-based flow for a later phase, so tenant membership is always
  granted by someone who already has it, never claimed unilaterally. (The
  live role-gate checks in these phases used directly-inserted `Membership`
  rows for exactly this reason.)
- The in-memory rate limiter (`src/lib/rateLimit.ts`) is correct for a single
  instance only; a multi-instance deployment needs a shared store (Redis).
- SUPER_ADMIN and the RLS `bypassRls` escape hatch exist in the data model
  and DB layer but have no UI yet.
- Table `capacity` and `section` are free-form/optional — no enforced list
  of sections yet.
- Menu item images are a plain URL field (validated as a URL, nothing more)
  — real upload to S3-compatible storage is deferred until that
  infrastructure is actually wired up, rather than half-building it now.
- A menu item has at most one *required* choice group (its variants, e.g.
  Size) — the brief's more general "required options / optional options"
  language is deliberately simplified to that shape plus independent
  optional add-ons, since every example in the brief fits it exactly and
  nothing in scope yet needs a second required group (e.g. Size **and**
  Crust). See `ARCHITECTURE.md`'s authentication/table-security section for
  the full reasoning.
- The menu belongs to the restaurant, not to an individual branch — there's
  no per-branch menu override yet.
- No payment provider yet — see `ARCHITECTURE.md` for the phase roadmap.
  (Guest ordering and coupons shipped in Phase 4, orders in Phase 5.)

## Known limitations added in Phase 4 (by design, for this phase)

- ~~No checkout or order creation~~ — **resolved in Phase 5.** A guest's
  cart is still never persisted server-side between requests; it's re-priced
  from scratch on every call, and only becomes durable at checkout.
- ~~`coupons.usageLimit` not enforced~~ — **resolved in Phase 5** by
  `coupon_redemptions`, counted and written inside the order transaction.
- There is no restaurant- or branch-level default tax rate — only the
  per-item `taxRateBasisPoints` override from Phase 3, treated as 0% when
  unset. A default rate is a small addition when it's actually needed;
  guessing at its shape now would mean revisiting it anyway.
- A coupon's `BRANCH` scope only checks the guest's current branch (from
  the resolved table) against the coupon's `scopeId` — there's no concept
  yet of a cart spanning multiple branches, since a guest's cart is always
  tied to the one table they scanned.
- The guest ordering page doesn't yet handle a table's QR code being
  scanned while the kitchen has gone fully offline for the day (e.g. after
  hours) — `restaurant.isActive`/`table.isActive` cover "permanently closed
  for this table," not "temporarily closed right now." A restaurant-level
  "accepting orders" toggle is still unbuilt — it stayed out of Phase 5
  because it's a settings concern, not an ordering one.

## Known limitations added in Phase 5 (by design, for this phase)

- Orders are still created `UNPAID`; a staff member marking an order `PAID`
  remains an honest "cash taken at the table", distinct from the verified
  Razorpay path added in Phase 6. Both converge on the same state machine.
- Real-time uses **SSE, not WebSockets** — a deliberate, documented
  narrowing of `ARCHITECTURE.md` §11 (reasoning in `src/lib/realtime/bus.ts`).
  `LISTEN/NOTIFY` does not replay events to a disconnected listener, so both
  the dashboard and the tracking page refetch on (re)connect and treat the
  stream purely as a change signal.
- The realtime listener is **one `LISTEN` connection per server process**.
  Correct for a single instance; a multi-instance deployment needs the
  Redis swap already described in §11 — the same caveat as the in-memory
  rate limiter.
- **Guest tracking polls every 10s rather than subscribing to SSE.** The
  stream is staff-authenticated and restaurant-scoped; a guest-facing
  variant would broadcast one table's activity to every device holding any
  tracking token for that restaurant. Polling an endpoint that returns only
  the caller's own order keeps a guest's view strictly their own.
- **Order numbers reset daily and are per-restaurant** (`001`, `002`…),
  which is what staff expect when calling one out — but they are not a
  stable global identifier. Use the order id for anything durable.
- An order's items are fixed once placed — no "add another round to table
  7" yet. A second round is simply a second order against the same table.
- `customer_sessions` is still unbuilt: guest contact details are stored per
  order, and nothing links a returning guest's orders together. That's a
  Phase 8 (customer management) concern, not an ordering one.

## Known limitations added in Phase 6 (by design, for this phase)

- **Not verified against Razorpay's live sandbox.** See the payments caveat
  under Next step above. The verification, idempotency and refund logic are
  genuinely tested with correctly-signed simulated webhooks; the three
  functions that call `api.razorpay.com` have not been exercised against the
  real API. Do one test-mode payment before trusting this in production.
- **No automatic reconciliation job.** If a webhook is never delivered *and*
  the guest closes their browser before the verify call completes, an order
  can sit `PENDING` despite a captured payment. `payments.providerOrderId`
  and `webhookEvents` hold everything a reconciliation sweep would need, but
  that sweep isn't written. Staff can still settle the order manually.
- **Refunds are recorded, not reconciled.** A provider-initiated refund or
  chargeback arriving by webhook is stored in `webhook_events` but not yet
  routed into `refunds` — only staff-initiated refunds are.
- **`webhook_events` is intentionally outside RLS**, because a webhook
  arrives before its tenant is known and unmatchable deliveries must still
  be recorded. It holds no tenant business data and is written only by the
  webhook route. `drizzle/0012` explains this at length — if anything ever
  reads it on a restaurant's behalf, it needs a `restaurant_id` and a policy
  first.
- **Payment currency is hardcoded to INR**, matching the Razorpay-for-India
  brief. The column exists so this is a small change, not a rework.
- No partial-payment or split-bill support: one order, one amount.

## Table QR / NFC ordering and pay-from-table

- **One link per table.** Every table has its own unguessable ordering URL
  (`{APP_BASE_URL}/order/{slug}/{token}`). The QR code and an NFC tag are just
  two carriers of that same URL, so there is nothing NFC-specific on the server.
- **NFC setup:** Dashboard -> Tables -> *View QR* -> *Copy link*, then write that
  link to the table's tag as a URL (NDEF) record, e.g. with the NFC Tools app.
  One tag per table. NTAG213/215 tags are plenty. Consider locking the tag
  (read-only) so guests can't overwrite it.
- **Rotating a table's link** (*Regenerate QR*) invalidates the printed QR *and*
  the NFC tag; rewrite the tag afterwards. This is by design for a lost tag.
- **Set `APP_BASE_URL` to your public https URL before printing/writing tags**;
  the token is baked into what you print.
- **Pay from the table:** with Razorpay configured, checkout reads "Place order
  & pay" and lands on the tracking page with the payment sheet already open.
  Without Razorpay credentials it stays pay-at-table. Guests can always pay
  later from the tracking page.
- Not verified against Razorpay's live sandbox (see the Phase 6 caveat), and
  the NFC tap itself needs checking on a real phone and tag -- it can't be
  tested in this build environment.

## Review flow (Phase 11)

After a payment is verified (or the meal is served/completed) the guest lands on
a thank-you page (`/order/track/{token}/thanks`) with a **Leave a review**
button (`/order/track/{token}/review`). Owners/managers set the review app's
address in **Dashboard -> Settings** (`PUT /api/settings/review`); leave it empty
and guests see an honest "coming soon" page.

- **No open redirect:** the destination is always the restaurant's own stored URL,
  never anything from the request. It must be `https://` (plain http only for
  localhost outside production), with no embedded credentials or other schemes.
- **Only eligible orders:** paid, served or completed; never cancelled/refunded.
- **Redirect right after ordering (opt-in):** tick *Send guests to the review page
  right after they place their order* in Dashboard -> Settings (stored as
  `restaurants.review_redirect_on_order`, migration 0018; `PUT /api/settings/review`
  accepts `redirectOnOrder`). Off by default. With online payment on, the guest is
  sent on as soon as payment is verified (via the thanks page). With pay-at-table, the
  guest is sent immediately after placing the order. Clearing the URL turns the
  switch off. Cancelled/refunded orders are still never sent. Trade-off: the guest
  leaves their order-tracking page (the external app cannot link back); the
  tracking link still works if they have it.
- **What the external app receives:** query parameters `restaurant` (slug),
  `order` (number), `placed` (unix seconds) and, if `REVIEW_LINK_SIGNING_SECRET`
  is set, `sig` = hex HMAC-SHA256(secret, `restaurant\norder\nplaced`). **Not**
  sent: tracking token, customer name/phone/email, amounts. Order numbers restart
  daily, hence `placed` is part of the identity. Verify the signature on the
  receiving side before trusting a review request.
- Verified live: unpaid -> bounced to tracking; paid -> thanks -> redirect with a
  signature recomputed independently and found valid; cancelled -> bounced;
  cleared URL -> placeholder; bad URLs (`javascript:`, `http://`, credentials)
  rejected.
- Next 16 note: dynamic pages/routes must read `params` as a Promise. A guard
  test (`tests/unit/asyncParams.test.ts`) enforces it.

## Hardening (Phase 10)

Request-size limits, trusted-proxy client-IP handling, production secret
validation, security headers, a zod security upgrade, constant-query menu and
list endpoints, a route-by-route auth/role test, a row-level-security coverage
test, concurrency tests, a `/api/health` endpoint, a Dockerfile, a tested
backup/restore procedure, and a measured load test. Details and the list of
remaining open items: `SECURITY.md`, `DEPLOYMENT.md`.

## Customers and analytics (Phase 8)

- **Customers** are created only when a guest types a phone number at checkout
  (`customers` table, unique per restaurant + normalised phone, so
  `+91 98765-43210` and `+919876543210` are one person). Anonymous guests stay
  anonymous. Spend/order counts/repeat flag are **computed from orders**, never
  stored. Migration `0016` backfills customers for orders placed before Phase 8
  (tested against real data).
- **Analytics** (`GET /api/analytics?preset=today|yesterday|last7|last30|custom&from=&to=`)
  and customers (`GET /api/customers`, `/api/customers/{id}`) are **owner/manager
  only**. Dashboard pages: `/dashboard/analytics`, `/dashboard/customers`.
- **What counts as a sale:** every order not CANCELLED/REFUNDED, including unpaid
  pay-at-table orders. Revenue = order total (after discount, incl. tax).
- **Day boundaries use the restaurant's timezone** (the first branch's timezone),
  ranges are half-open `[start, end)`, custom ranges max 366 days.
- **Repeat rate** = identified customers in the range who have 2+ sales
  all-time up to the end of the range, divided by identified customers in the
  range. Orders without a phone number are reported separately, not guessed at.
- **"Slowest items"** comes from the current active menu so never-sold items
  appear first; "Top items" comes from order snapshots, so renamed/deleted items
  still count.

## AI layer (Phase 9)

- **Insights** (`/dashboard/insights`, `GET /api/ai/insights`) are computed with
  plain statistics and rules, no language model: weekday-average sales forecast
  with a damped 2-week trend and a +-1 std dev band, typical busy hours per
  weekday, expected item demand (last 28 days scaled to 7), declining items
  (down 30%+ vs the previous 28 days), promotion candidates (bottom quartile of
  the available menu, ignoring items under 14 days old), bought-together pairs,
  customer segments (new / one-time / regular / loyal / at risk / lost) with
  churn risk measured against each customer's own usual gap, and anomalies.
- **Assistant** (`POST /api/ai/assistant`, owner/manager only, rate-limited,
  audited by mode and tools used, not by question text): with
  `ANTHROPIC_API_KEY` set a model answers by calling the read-only tools; with
  no key, or if the provider is down, built-in rules answer the common questions
  (revenue and why it changed, average order value, busiest hours, coupons,
  tables, losing items, what to promote, forecasts, anomalies, customers).
  Requests to *change* things (prices, coupons, menu, campaigns) are declined:
  no such tool exists.
- **Safety:** tools are read-only; the restaurant comes from the session and a
  tool call that names one is rejected; roles are re-checked on every call;
  results contain no customer names/phones/emails; the assistant is told to use
  only tool numbers and to say so when data is missing.
- **Optional env:** `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` (default
  `claude-sonnet-5-5`). **Privacy:** with a key set, the aggregated figures a
  question needs (revenue, item names and counts, table names, coupon codes) are
  sent to Anthropic's API to write the answer. No customer personal details are
  included. Leave the key unset to keep everything in-house.

## Known limitations added in Phase 9 (by design, for this phase)

- **The live language-model path has not been run against Anthropic's API in
  this build** (no key or network access here). The tool-calling loop, safety
  rules and fallback are tested with a scripted fake client, and the request
  follows the documented Messages API, but run one real question with a real key
  before relying on it.
- **Forecasts are baselines, not machine learning.** They need about 2+ weeks of
  history (and say so when they don't have it), can't know about holidays,
  weather or one-off events, and the weekday bands are narrow for very regular
  data. Use them for rough staffing and prep, never for money decisions.
- **No margin or inventory analysis**: the app stores selling prices only, no
  costs or stock, so those are reported as unavailable rather than estimated.
- **Anomaly rules use fixed thresholds** (for example 2x the baseline rate and a
  minimum sample size) and will be quiet for very small restaurants. Staff
  patterns compare people against teammates and can have innocent causes;
  they are worded as review prompts for that reason.
- **Customer insights cover only guests who gave a phone number**, and a
  returning guest who gives a different number is a different customer.
- The rule-based fallback recognises common phrasings by keyword; unusual
  wording gets a "here is what I can answer" reply rather than a guess.
- The Insights page runs live queries on every load (fine at cafe scale).

## Known limitations added in Phase 8 (by design, for this phase)

- Customers are identified by phone only: a guest who gives a different number
  next time is a different customer; there is no merge tool yet.
- No phone verification (OTP): anyone can type any number, so treat customer
  data as self-reported.
- One timezone per restaurant for analytics (mixed-timezone chains would need
  per-branch reports). No CSV export and no branch filter yet.
- Analytics run live SQL on every load (fine at cafe scale, indexed on
  `(restaurant_id, placed_at)`); very large tenants would want pre-aggregation.
- The role gate on these routes uses the same guard as other management
  routes, but wasn't separately exercised with a KITCHEN account in a live run.

## Known limitations added in Phase 7 (by design, for this phase)

- **Requests are signals, not a ticketing system.** One open request per
  type per table (a repeat tap returns the existing one); no assignment to a
  specific staff member, no SLA timers, no request history screen beyond
  `GET /api/staff-requests?includeResolved=true`.
- **Staff request notes are guest-supplied free text** (max 300 chars,
  rendered as plain text, never HTML). The guest UI doesn't expose the note
  field yet; the API accepts it.
- **KITCHEN role can't see guest requests** (floor/management only).
- **Table ORDERING is best-effort and optimistic**: it is set when a guest
  opens the menu and is never reverted if they leave without ordering; staff
  reset the table manually.
- **Live updates** reuse the Phase 5 SSE stream (`/api/orders/stream`) with
  two new event types, `staff_request.created` / `staff_request.updated`.
- Phase 7 was rebuilt after a sandbox reset; it passes its tests and the
  production build, but had no live end-to-end run in the rebuilt copy.

## Project structure

```
src/
  app/
    (auth)/login, (auth)/register     — public auth pages
    (dashboard)/dashboard             — protected dashboard shell
      tables/                         — Phase 2: branch + table management UI
      menu/                           — Phase 3: category + item management UI
      coupons/                        — Phase 4: coupon management UI
      orders/                         — Phase 5: live staff order dashboard
    order/[slug]/[tableToken]/        — Phase 4: public guest ordering page
    order/track/[trackingToken]/      — Phase 5: public guest order tracking
    api/
      auth/                           — register, login, logout, session, refresh
      branches/                       — list, create, update
      tables/                         — list, create, update, QR, rotate-token
      menu/
        categories/                   — list, create, update, delete
        items/                        — list, create, update, delete
        items/[itemId]/variants/      — create, update, delete
        items/[itemId]/addons/        — create, update, delete
      coupons/                        — list, create, update, delete
      order/[slug]/
        [tableToken]/                 — resolve a QR/NFC token to restaurant/branch/table
        menu/                         — public menu read
        cart/                         — server-side cart pricing + coupon application
        checkout/                     — Phase 5: place a real order
      order/track/[trackingToken]/    — Phase 5: public guest order tracking
      orders/                         — Phase 5: staff order list
      orders/[orderId]/status/        — Phase 5: state-machine transitions
      orders/stream/                  — Phase 5: SSE realtime feed (tenant-scoped)
      orders/[orderId]/refund/        — Phase 6: staff refund (management only)
      payments/intent/                — Phase 6: create a Razorpay order
      payments/verify/                — Phase 6: verify a client-reported payment
      payments/webhook/               — Phase 6: authoritative signed webhook
  components/
    AuthShell.tsx, Field.tsx, LogoutButton.tsx, DashboardNav.tsx
    tables/TablesManager.tsx          — Phase 2 dashboard UI
    menu/MenuManager.tsx              — Phase 3 dashboard UI
    coupons/CouponsManager.tsx        — Phase 4 dashboard UI
    order/GuestOrderApp.tsx           — Phase 4 guest ordering UI (+ Phase 5 checkout)
    order/OrderTracker.tsx            — Phase 5 guest order tracking UI
    orders/OrdersBoard.tsx            — Phase 5 live staff order dashboard
  db/
    schema.ts                         — Drizzle schema (source of truth)
    client.ts                         — pg Pool + drizzle instance + withRlsContext
    migrate.ts                        — migration runner
  lib/
    auth/                             — password, jwt, session, cookies, register/login logic, requireContext (route guard)
    tenant/                           — tenant context resolution, slug generation, role checks
    branches/, tables/                — Phase 2 service layer (+ token generation, QR rendering)
    menu/                             — Phase 3 service layer (categories, items, variants, addons)
    coupons/                          — Phase 4 service layer (CRUD + evaluateCoupon discount logic)
    guest/                            — Phase 4 service layer (token resolution, public menu, cart pricing)
    orders/                           — Phase 5 service layer + stateMachine.ts (pure transition/role rules)
    realtime/                         — Phase 5 LISTEN/NOTIFY event bus feeding SSE
    ai/                               — Phase 9: forecasts, insights, anomalies, read-only tools, assistant, LLM client
    customers/                        — Phase 8: phone normalisation, upsert, summaries
    analytics/                        — Phase 8: timezone-aware ranges + report queries
    staffRequests/                    — Phase 7: guest requests service + state transitions
    payments/                         — Phase 6 razorpay.ts (secrets + HMAC) & service.ts (verify/webhook/refund)
    audit/                            — audit log writer
    validation/                       — zod schemas
    rateLimit.ts, http.ts
  middleware.ts                       — UX-layer redirect (NOT the authorization boundary)
drizzle/                              — SQL migrations (schema + RLS policies)
tests/
  unit/                               — password, jwt, rate limit, role checks, order state machine,
                                         payment signature verification
  integration/                        — auth flow, session lifecycle, tenant isolation, branches, tables,
                                         menu categories, menu items/variants/addons, coupons, guest ordering,
                                         orders (snapshotting, coupon limits, transitions, tracking),
                                         payments (webhook idempotency, amount mismatch, refunds)
```
