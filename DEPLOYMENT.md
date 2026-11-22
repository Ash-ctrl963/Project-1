# Deployment guide

## 1. Database

```sql
CREATE ROLE app_user LOGIN PASSWORD '<strong password>';   -- NOT superuser, NOT BYPASSRLS
CREATE DATABASE restaurant_platform OWNER app_user;
```

Apply migrations with the app role: `DATABASE_URL=... npm run db:migrate`
(idempotent; run on every deploy before starting the new version).

Verify isolation is live: `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname='app_user';`
must return `f | f`.

## 2. Environment

Copy `.env.example`. Required in production: `DATABASE_URL`,
`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (each >= 32 random chars, different;
`openssl rand -base64 48`), `APP_BASE_URL` (public https URL: it is printed
into QR codes and NFC tags), `TRUSTED_PROXY_COUNT`. Optional: `RAZORPAY_*`
(unset = pay at table), `ANTHROPIC_API_KEY`.

## 3. Run

- Node: `npm ci && npm run build && npm run start` (port 3000), or
  `docker build -t restaurant-platform .` (not built in the authoring
  environment; check it once).
- Put TLS-terminating proxy in front (HSTS is sent by the app).
- Liveness/readiness: `GET /api/health` -> `{"status":"ok"}` or 503 if the DB is down.
- Real-time uses one long-lived SSE connection per open dashboard and a single
  `LISTEN` connection per process; configure the proxy not to buffer or
  time out `text/event-stream` (the app sends `X-Accel-Buffering: no` and a
  25 s keep-alive).

## 4. Backups (tested)

Row-level security applies even to the table owner, so a dump taken as
`app_user` **fails** (by design). Take it with an admin role:

```bash
pg_dump -Fc -h <host> -U <admin_role> restaurant_platform -f backup.dump
```

Restore into a fresh database **keeping ownership** (do not use `--no-owner`,
or `app_user` loses access):

```bash
createdb restaurant_platform_restored
pg_restore -d restaurant_platform_restored backup.dump
```

This was verified: row counts match and RLS (19 forced tables, 19 policies)
survives the restore. Schedule it, keep copies off the server, and rehearse a
restore periodically.

## 5. Observability

Currently: `console.error` for unexpected failures (never request bodies or
secrets), an `audit_logs` table for auth, order, refund and AI-query events,
and `/api/health`. Not yet built: metrics, tracing, alerting; add an
error-tracking service and uptime monitor on `/api/health` before launch.

## 6. Scaling notes

- Rate limiter is per process; use Redis for more than one instance.
- Measured on a 2-core sandbox with the load generator on the same machine
  (production build): guest menu ~165 req/s (p50 ~280 ms at 50 concurrent),
  QR token resolve ~390 req/s (p50 ~125 ms), health ~1,085 req/s. Checkout is
  limited to 10/min/IP by design. These are indicative, not a capacity plan.
- If the guest menu becomes the bottleneck, cache it per restaurant for a few
  seconds (invalidate on menu edits) before adding hardware.
