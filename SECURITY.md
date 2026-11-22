# Security review (Phase 10)

A self-review of this codebase by its authors, **not** an independent
penetration test. Phase 11 is where an external review plugs in; treat that as
required before real customer data or real payments.

## What was checked and how

| Area | Result | Evidence |
|---|---|---|
| Every API route requires auth unless on an explicit public allow-list | Pass | `tests/integration/routeSecurity.test.ts` walks every `route.ts`; a new unauthenticated route fails the build until justified |
| Role enforcement (KITCHEN account blocked from management routes) | Pass | Same file: 14 management endpoints return 403 for a real KITCHEN membership, orders list still 200 |
| Tenant isolation | Pass | Forced row-level security on every table with `restaurant_id`; `rlsCoverage.test.ts` fails if a new tenant table lacks it; cross-tenant tests in each feature suite |
| Tables without RLS | Documented | `restaurants`, `users` (tenant roots), `sessions` (hashed refresh tokens, user-level, server-only), `webhook_events` (see drizzle/0012) |
| Dependency vulnerabilities | Fixed | `npm audit` found zod < 4.6.6 (memory exhaustion, high). Upgraded to 4.6.7; audit now reports 0 |
| Request body size | Fixed | `readJsonBody` caps JSON at 64 KB, counting streamed bytes, on every JSON route |
| Client IP spoofing (rate-limit bypass via `X-Forwarded-For`) | Fixed | IP read from the trusted end of the header (`TRUSTED_PROXY_COUNT`) |
| Weak JWT secrets in production | Fixed | App refuses to sign tokens in production with missing, <32-char, placeholder, or identical access/refresh secrets (`jwtSecrets.test.ts`) |
| Security headers | Present | CSP, HSTS, X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, COOP; `no-store` on all `/api/*`; `X-Powered-By` removed. Verified on a production build |
| Login brute force | Present | Three rate-limit buckets (email+IP, email, IP) |
| Payments | Present | Constant-time HMAC, server-side amount re-check, webhook raw-body verification, idempotent webhooks (Phase 6 tests) |
| AI assistant | Present | Read-only tool registry, strict schemas, tenant from session, no PII in tool output (Phase 9 tests) |
| Concurrency | Pass | Simultaneous checkouts get unique order numbers; a coupon limit of 1 is never exceeded |
| Query efficiency | Fixed | Guest and staff menu lists did 2 queries *per item*; now constant (regression-tested). Staff order/table lists also constant |

| Review redirect (Phase 11) | Pass | Destination is only the restaurant's stored https URL (no open redirect); credentials/`javascript:`/http rejected; eligibility enforced server-side; no tracking token or customer data in the redirect; HMAC signature verified independently in a live run |
| Next 16 async `params` | Fixed | Two new pages 404'd in a real server because of sync `params`; guard test added |

## Findings that remain open (accepted for now, with the fix)

1. **Rate limiting is in process memory.** Correct for one instance; with
   several instances each keeps its own counters, so limits multiply. Move to
   Redis before scaling horizontally.
2. **CSP allows `script-src 'unsafe-inline'`** (Next.js inline bootstrap).
   Moving to nonce-based CSP via middleware removes it.
3. **CSRF relies on `SameSite=Lax` cookies**, which stop cross-site POSTs from
   carrying the session. There is no token or `Origin` check. Adding an
   `Origin`/`Sec-Fetch-Site` check on state-changing routes would be defence in
   depth.
4. **No phone verification (OTP)** for customer records; they are self-reported.
5. **Audit logs are not tamper-evident** (ordinary rows). Ship them to
   append-only storage for compliance.
6. **No account lockout/MFA for staff**; rate limiting only.
7. **Razorpay API calls untested against the real sandbox** (no network here).
8. **The Anthropic model path is untested against the real API**; only the
   scripted-fake and rule-based paths are exercised.
9. **Dockerfile not built here** (no Docker in the build environment).

## Operational security notes

- **The application's database role must NOT be a superuser or have
  BYPASSRLS.** Either silently disables tenant isolation. The test suite's
  isolation tests would fail if it were.
- Backups need a role that bypasses RLS (see DEPLOYMENT.md); a backup run as
  the app role fails loudly rather than producing a partial dump.
- Set `TRUSTED_PROXY_COUNT` to match your real proxy chain.
- Rotate `JWT_*` secrets by deploying new ones (this logs everyone out).
