# Security

Targets: OWASP ASVS / Top 10 practices (not a certification claim).

| Control | Status |
|---|---|
| Password hashing (Better Auth scrypt), min length 10 | Configured (Phase 2) |
| Session cookies httpOnly, secure, sameSite=lax | Configured (Phase 2) |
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
| Device authentication | Hashed API keys in `devices` (Phase 6) |
| Privilege escalation | Receptionist cannot create admins, set roles or approve; staff-created subscribers stay pending; users cannot self-approve via `/update-user` (tested) |
| Sessions | Ban revokes sessions (tested: next request 401); QR tokens die with their session |
| Business-rule bypass | Lifecycle, ownership, ledger-bound and capacity rules enforced by DB triggers/constraints, not only services |
| Guest data | Name + phone (+ optional email) only; anonymization after inactivity (planned job) |
| Audit trail | Append-only `audit_logs` (trigger-protected) |
| Error handling | Generic 500 body; internals logged server-side only; 100 KB body limit (413) |
| Admin bootstrap | `admin:create` script; password from env or generated and shown once; never stored in the repo |
| Secrets | `.env` git-ignored; `.env.schema` holds names only; varlock marks values sensitive |
| Personal data | Only name, phone, email (decision D4); no data inside QR codes |

Dependency review: `npm audit` reports 0 vulnerabilities (2026-12-07).
