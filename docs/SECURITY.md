# Security

Targets: OWASP ASVS / Top 10 practices (not a certification claim).

| Control | Status |
|---|---|
| Password hashing (Better Auth scrypt), min length 10 | Configured (Phase 2) |
| Session cookies httpOnly, secure, sameSite=lax | Configured (Phase 2); verified over HTTP and in Chrome (Day 10, `docs/day-10/README.md`) |
| Role permissions (admin / receptionist / subscriber) | `requirePermission` guard on every protected route; tested (Phase 3) |
| Financial permissions per receptionist | Off by default; admin-only grant/revoke (`user:set-role`), checked from the DB on each request; grantee/grantor enforced by trigger; role change drops grants; every change and financial operation audited (tested) |
| Account approval gate, suspension (ban) | Enforced server-side (403); client-supplied `role`/`approvalStatus` refused at sign-up; tested |
| SQL injection | Drizzle parameterized queries only; no string-built SQL |
| Input validation | Zod (strict bodies) on every route; phone/locale also validated in Better Auth hooks for sign-up and `/update-user` |
| Rate limiting | Better Auth (100/min) + `/api/v1` per-IP limiter (300/min, 429 + Retry-After); in-memory |
| CORS | Single allowed origin from `CORS_ORIGIN` |
| Security headers | Hono `secureHeaders` (nosniff, frame SAMEORIGIN, etc.) on all responses; CSP/HSTS tuning in Phase 9 |
| QR replay | Single-use hashed tokens, 30 s TTL, bound to an active subscriber device and session; replay, expiry and revoked devices refused by trigger (DB-tested) |
| Subscriber devices | WebCrypto public keys (software-bound, not hardware-attested); no fingerprinting; limit 1 by default; immediate revocation (DB-tested; API Phase 6) |
| Device authentication | `X-Device-Key` (32 random bytes) stored as SHA-256 in `devices`; shown once; rotate and revoke (audited); `last_seen_at` heartbeat. Offline uploads need the device key **and** a staff session; only `reception_scanner` devices may upload |
| Subscriber QR | ECDSA P-256 signature by the enrolled, admin-approved device over `360qr:<device>:<timestamp>` (±60 s, strictly increasing); token single-use, 30 s, stored as SHA-256, bound to device and session; redemption is one atomic UPDATE (concurrent scans: one wins) |
| Hardware honesty | Simulators are labelled and refused on door confirmation; access decision ≠ door opened; no real hardware has been tested |
| Overtime and money | Server time only (client clocks ignored); tariff frozen at booking; charges immutable, adjustments append-only; paid ≤ due; refunds ≤ paid; review charges need `charge.approve`; discounts need `charge.discount`, a reason, and stay under the receptionist's own ceiling (`staff_discount_limits`, default 0 %), cumulative and lock-protected; overtime tariffs must have a cap; reaching it sends the charge to review |
| Unpaid charges | Admin policy (grace, threshold, mode) and audited exemptions; entry/booking refusals explain the amount; exit is never refused |
| Attendance corrections | Separate grants for entry, exit, review and financial effect; reason mandatory; old/new values kept; direct edits refused by triggers; all audited |
| Subscriber data | `/me/charges`, `/me/attendance` return own rows only (others → 404); occupancy hides overtime amounts without `payment.read` |
| Privilege escalation | Receptionist cannot create admins, set roles or approve; staff-created subscribers stay pending; users cannot self-approve via `/update-user` (tested) |
| Sessions | Ban revokes sessions (tested: next request 401); QR tokens die with their session |
| Business-rule bypass | Lifecycle, ownership, ledger-bound and capacity rules enforced by DB triggers/constraints, not only services |
| Guest data | Name + phone (+ optional email) only; irreversible anonymization after inactivity (daily job, dry run by default, explicit `{confirm: true}` for a manual run, admin only); debtors kept until settled; audit stores ids only |
| Audit trail | Append-only `audit_logs` (trigger-protected) |
| Error handling | Generic 500 body; internals logged server-side only; 100 KB body limit (413) |
| Admin bootstrap | `admin:create` script; password from env or generated and shown once; never stored in the repo |
| Secrets | `.env` git-ignored; `.env.schema` holds names only; varlock marks values sensitive |
| Personal data | Only name, phone, email (decision D4); no data inside QR codes |

Dependency review: `npm audit` reports 0 vulnerabilities (2026-12-07).

## Day 10 review (2026-12-08)

OWASP Top 10:2025 review of A01, A02, A05 and A07: findings, evidence and decisions are in `docs/day-10/README.md` §13.
- **Client IP:** `apps/server/src/lib/client-ip.ts` replaces client-supplied `X-Forwarded-For` / `X-Real-IP` before the rate limiters, Better Auth and audit logs read them. Set `TRUSTED_PROXY_HOPS` to the number of reverse proxies in front of the API.
- **Web headers** (`apps/web/next.config.ts`): `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a `Permissions-Policy` allowing the camera on this origin only, HSTS in production, no `X-Powered-By`.
- **Secrets:** `.env.*` ignored (templates excepted); `.claude/settings.json` denies agent access to env files and keys; the history scan (48 commits) found no real secret.
- **Accepted risk:** sign-up reveals that an email is registered (422); this is mitigated by the sign-up rate limit, which can no longer be bypassed.
