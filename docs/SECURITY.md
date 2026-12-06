# Security

Targets: OWASP ASVS / Top 10 practices (not a certification claim).

| Control | Status |
|---|---|
| Password hashing (Better Auth scrypt), min length 10 | Configured (Phase 2) |
| Session cookies httpOnly, secure, sameSite=lax | Configured (Phase 2) |
| Role permissions (admin / receptionist / subscriber) | Defined in `packages/auth/src/permissions.ts`; route enforcement in Phase 3 |
| Account approval gate, suspension (ban) | Schema ready; enforcement in Phase 3 |
| SQL injection | Drizzle parameterized queries only; no string-built SQL |
| Input validation | Zod on every route (Phase 3+) |
| Rate limiting | Better Auth rate limit + API middleware (Phase 3) |
| CORS | Single allowed origin from `CORS_ORIGIN` |
| Security headers (CSP, HSTS, frame-ancestors) | Phase 9 |
| QR replay | Single-use hashed tokens, 30 s TTL, atomic redemption (DB-tested) |
| Device authentication | Hashed API keys in `devices` (Phase 6) |
| Audit trail | Append-only `audit_logs` (trigger-protected) |
| Secrets | `.env` git-ignored; `.env.schema` holds names only; varlock marks values sensitive |
| Personal data | Only name, phone, email (decision D4); no data inside QR codes |

Dependency review: `npm audit` reports 0 vulnerabilities (2026-12-06).
