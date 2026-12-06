# Security

Targets: OWASP ASVS / Top 10 practices (not a certification claim).

| Control | Status |
|---|---|
| Password hashing (Better Auth scrypt), min length 10 | Configured (Phase 2) |
| Session cookies httpOnly, secure, sameSite=lax | Configured (Phase 2) |
| Role permissions (admin / receptionist / subscriber) | `requirePermission` guard on every protected route; tested (Phase 3) |
| Account approval gate, suspension (ban) | Enforced server-side (403); client-supplied `role`/`approvalStatus` refused at sign-up; tested |
| SQL injection | Drizzle parameterized queries only; no string-built SQL |
| Input validation | Zod (strict bodies) on every route; phone/locale also validated in Better Auth hooks for sign-up and `/update-user` |
| Rate limiting | Better Auth (100/min) + `/api/v1` per-IP limiter (300/min, 429 + Retry-After); in-memory |
| CORS | Single allowed origin from `CORS_ORIGIN` |
| Security headers | Hono `secureHeaders` (nosniff, frame SAMEORIGIN, etc.) on all responses; CSP/HSTS tuning in Phase 9 |
| QR replay | Single-use hashed tokens, 30 s TTL, atomic redemption (DB-tested) |
| Device authentication | Hashed API keys in `devices` (Phase 6) |
| Audit trail | Append-only `audit_logs` (trigger-protected) |
| Error handling | Generic 500 body; internals logged server-side only; 100 KB body limit (413) |
| Admin bootstrap | `admin:create` script; password from env or generated and shown once; never stored in the repo |
| Secrets | `.env` git-ignored; `.env.schema` holds names only; varlock marks values sensitive |
| Personal data | Only name, phone, email (decision D4); no data inside QR codes |

Dependency review: `npm audit` reports 0 vulnerabilities (2026-12-06).
