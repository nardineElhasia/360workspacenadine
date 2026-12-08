# Day 10: Authentication, Admin Dashboard and Security

360 Space (Tanmia 360). This exercise reviews and verifies the existing authentication and authorization. No functionality was rebuilt, and production auth remains **Better Auth database sessions**. The JWT part is a separate lab that runs only in tests.

## 1. Authentication architecture

```mermaid
flowchart LR
  B[Browser: Next.js web :3001] -- "fetch, credentials: include" --> H[Hono API :3000]
  H -- "/api/auth/*" --> BA[Better Auth handler]
  H -- "/api/v1/*" --> MW[loadSession → requirePermission / requireFinancial]
  BA --> DB[(PostgreSQL: user, account, session)]
  MW -- "getSession: cookie → session row → user" --> DB
  MW -- "staff_permissions (per request)" --> DB
```

- **Identity:** the `user` table holds the role (`admin`, `receptionist`, `subscriber`), `approvalStatus` and `banned`.
- **Credentials:** `account.password` stores a **scrypt** hash (`salt:key`, from Better Auth's default hasher). Plain text is never stored, and a test checks this.
- **Sessions:** a `session` row holds a random token. The cookie carries `token.HMAC-SHA256(token, BETTER_AUTH_SECRET)`. Every request:
  1. checks the signature;
  2. looks up the row;
  3. checks `expiresAt`;
  4. loads the user.

  Cookie caching is **off**, so revocation, bans, role changes and grant changes all take effect on the next request.
- **Lifetime:** 7 days (`Max-Age=604800`), with the expiry pushed forward once a day while the session is in use (Better Auth defaults). An expired row is refused.
- **Revocation:** sign-out deletes the session row. An admin can use `ban-user` or `revoke-user-sessions`, which delete every session of that user.

## 2. Login and session flow

```mermaid
sequenceDiagram
  participant U as Browser
  participant A as Hono /api/auth (Better Auth)
  participant V as Hono /api/v1
  participant D as PostgreSQL
  U->>A: POST /api/auth/sign-in/email {email, password}
  A->>D: user + account (scrypt verify)
  alt wrong password / unknown email
    A-->>U: 401 INVALID_EMAIL_OR_PASSWORD (no Set-Cookie, no session row)
  else valid
    A->>D: INSERT session (token, expiresAt = now + 7d)
    A-->>U: 200 + Set-Cookie: better-auth.session_token=…; HttpOnly; Secure; SameSite=Lax
  end
  U->>V: GET /api/v1/admin/… (Cookie)
  V->>D: verify signature → session row → user → role / staff_permissions
  alt no / forged / expired / revoked cookie
    V-->>U: 401 UNAUTHENTICATED
  else role or grant missing, pending, banned
    V-->>U: 403 FORBIDDEN / ACCOUNT_NOT_APPROVED
  else allowed
    V-->>U: 200
  end
  U->>A: POST /api/auth/sign-out
  A->>D: DELETE session
  A-->>U: 200 + Set-Cookie: …=; Max-Age=0
```

## 3. Source files

| Concern | File |
|---|---|
| Better Auth config (cookies, hashing, admin plugin, hooks) | `packages/auth/src/index.ts` |
| Role → permission matrix | `packages/auth/src/permissions.ts` |
| Auth route mount `/api/auth/*`, CORS, secure headers | `apps/server/src/app.ts` |
| Session loading, 401/403 guards | `apps/server/src/middleware/auth.ts` |
| Database-backed staff grants (`requireFinancial`) | `apps/server/src/lib/financial.ts` |
| Grant management API | `apps/server/src/modules/staff/routes.ts` |
| Session, user and account tables | `packages/db/src/schema/auth.ts` |
| Web sign-in, sign-out and role gate | `apps/web/src/components/sign-in-form.tsx`, `apps/web/src/components/app/app-shell.tsx`, `apps/web/src/components/app/app-gate.tsx` |
| Day 10 API tests | `apps/server/test/day10-auth.test.ts` |
| Day 10 Chrome E2E | `apps/server/test/e2e/day10.e2e.ts` |
| JWT lab (test-only) | `apps/server/test/lab/jwt-lab.ts` |
| HTTP evidence script | `apps/server/test/lab/day10-evidence.ts` |

## 4. Cookie security

| Attribute | Value | Why |
|---|---|---|
| `HttpOnly` | on | Scripts cannot read the session. In Chrome, `document.cookie` does not contain it (E2E). |
| `Secure` | on, always | The cookie is sent only over HTTPS. Browsers treat `localhost` as secure, so development still works. With an `https://` `BETTER_AUTH_URL`, the name gets the `__Secure-` prefix (tested). |
| `SameSite` | `Lax` | The cookie is not sent on cross-site sub-requests (CSRF). Better Auth also checks `Origin` against `trustedOrigins`. |
| `Path` / `Max-Age` | `/` / `604800` | Session lifetime of 7 days. Sign-out sends `Max-Age=0`. |
| Signature | HMAC-SHA256 with `BETTER_AUTH_SECRET` | A forged or edited cookie answers 401. The secret comes from env (varlock), never from the repo. |

## 5. Roles and permissions (server-enforced)

Role permissions are in code (`permissions.ts`). Financial permissions are rows in `staff_permissions`, read on **every** request.

| Area | Subscriber | Receptionist | Admin |
|---|---|---|---|
| Own profile, bookings, subscriptions, QR, charges | ✅ | n/a | ✅ |
| `/reception/*`: entry and exit, occupancy, bookings for anyone, guests, visits | 403 | ✅ | ✅ |
| `/reception/attendance/corrections`, `/reception/offline` review | 403 | only with a grant (`attendance.*`) | ✅ |
| Read the user list, subscriptions and ledger; record usage | 403 | ✅ | ✅ |
| Approve or reject registrations | 403 | 403 | ✅ |
| Payments, refunds, charges, discounts, finance report | 403 | only with a grant (`payment.*`, `charge.*`, `report.finance`) | ✅ |
| Spaces, plans, settings, policies, guest rates, devices, overtime, audit, insights, privacy | 403 | 403 | ✅ |
| Manage staff grants, roles, bans, sessions (`/api/auth/admin/*`) | 403 | 403 (set-role, create admin, impersonate tested) | ✅ |

## 6. Actual HTTP results

Produced by `npx tsx test/lab/day10-evidence.ts`: the real API on a real socket (`:3999`), using the `workspace360_day10_test` database. Token values are masked.

```
Sign in member (wrong password)  POST /api/auth/sign-in/email → HTTP 401   (no Set-Cookie)
Sign in admin                    POST /api/auth/sign-in/email → HTTP 200
  Set-Cookie: better-auth.session_token=SY5NBJ…; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=Lax
No cookie                        GET /api/v1/admin/users        → HTTP 401
Forged cookie                    GET /api/v1/admin/users        → HTTP 401
Subscriber on staff route        GET /api/v1/reception/occupancy → HTTP 403
Receptionist on admin-only route GET /api/v1/admin/settings     → HTTP 403
Receptionist on reception route  GET /api/v1/reception/occupancy → HTTP 200
Admin on admin route             GET /api/v1/admin/settings     → HTTP 200
Sign out                         POST /api/auth/sign-out        → HTTP 200
  Set-Cookie: better-auth.session_token=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax
Old cookie after sign-out        GET /api/v1/me                 → HTTP 401
```

### Automated coverage (`day10-auth.test.ts`, 20 tests)

The suite lists every `/admin` and `/reception` route **from the router itself**: 81 routes, built from `createApiRoutes().routes`. A route added later is checked automatically.

| # | Requirement | Result |
|---|---|---|
| 1.1 | Valid login: 200 and a session cookie that authenticates `/api/v1/me` | ✅ |
| 1.2 | HttpOnly, Secure, SameSite=Lax, Path, Max-Age | ✅ |
| 1.3 | HTTPS URL: `__Secure-` prefixed Secure cookie | ✅ |
| 1.4 | Password stored as a scrypt hash | ✅ |
| 1.5 | Wrong password or unknown email: 401, no Set-Cookie, no new session row | ✅ |
| 1.6 | Sign-out: 200, `Max-Age=0`, session row deleted, old cookie gets 401 | ✅ |
| 2.1 | No cookie: 401 on all 81 staff routes | ✅ |
| 2.2 | Three kinds of forged cookie (random, bad signature, edited token): 401 on all 81 | ✅ |
| 2.3 | Approved subscriber: 403 on all 81 | ✅ |
| 2.4 | Receptionist without grants: 403 on every admin-only route (all except 6 listed role routes) | ✅ |
| 2.4b | Receptionist cannot use `set-role`, `create-user` with role admin, or `impersonate-user` (403, database unchanged) | ✅ |
| 2.5 | Correct role or permission: 200 (admin users/settings/audit; reception occupancy/open visits/subscriptions) | ✅ |
| 2.5b | Database grant `payment.read`: 403, then 200 after the grant, then 403 after revoking it, with no new sign-in | ✅ |
| 2.5c | Role changed in the database takes effect on the next request (403) | ✅ |
| 2.6 | Expired session (`expiresAt` in the past): 401 | ✅ |
| 2.6b | Session revoked by an admin (`revoke-user-sessions`): 401 | ✅ |
| 3.x | JWT lab: 4 tests (§7) | ✅ |

### Chrome E2E (`e2e/day10.e2e.ts`, 6 tests, real Chrome → Next.js → Hono → PostgreSQL)

1. Wrong password in the login form: `POST sign-in` returns 401, the error message shows, the page stays on `/login`, there is no session cookie, and `/api/v1/me` returns 401.
2. Login: Chrome stores the cookie with `httpOnly: true, secure: true, sameSite: "Lax"`, and `document.cookie` does not contain it.
3. A subscriber opening `/admin/users` is refused. `fetch` calls from the page to `/admin/users`, `/admin/settings` and `/reception/occupancy` get **403 from the server**.
4. Receptionist: `/reception/occupancy` returns 200, while `/admin/settings`, `/admin/audit` and `/admin/payments` return 403.
5. Sign-out from the account menu: the cookie is removed, the API returns 401, replaying the old cookie value returns 401, and `/admin` redirects to `/login`.
6. Session revoked by an admin: the API returns 401 and the browser returns to `/login`.

## 7. JWT tampering demonstration (stretch, test-only)

`test/lab/jwt-lab.ts` creates HS256 tokens with `node:crypto` and runs a separate Hono app with the route `GET /lab/admin-only`. It is never mounted in the production API (a test asserts 404 there), and it is not in the production bundle (`tsdown` builds `src/index.ts`).

```
token   : eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJleHAiOjE3OTY3NTA0NjQsInJvbGUiOiJzdWJzY3JpYmVyIiwic3ViIjoibWVtYmVyLTEifQ.Ss5JEhVvS8trC4wjYpitnRm1J-_0-RKnBREQU-BxwWs
payload : {"exp":1796750464,"role":"subscriber","sub":"member-1"}
forged  : eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJleHAiOjE3OTY3NTA0NjQsInJvbGUiOiJhZG1pbiIsInN1YiI6Im1lbWJlci0xIn0.Ss5JEhVvS8trC4wjYpitnRm1J-_0-RKnBREQU-BxwWs
payload : {"exp":1796750464,"role":"admin","sub":"member-1"}
genuine subscriber token → HTTP 403 {"error":{"code":"FORBIDDEN"}}
forged admin token       → HTTP 401 {"error":{"code":"INVALID_TOKEN"}}
```

Anyone can **read** a JWT payload, because it is only base64url. Editing it breaks the HMAC, because the signature covers `header.payload`. The verifier recomputes the HMAC and compares it in constant time, so the forged token gets 401. The tests also reject `alg: none`, a token signed with the wrong key, an expired token and a missing token.

**Why production does not use JWT:** a database session can be revoked immediately (sign-out, ban, role or grant change). A stateless JWT stays valid until it expires.

## 8. Security issues found and corrected

| # | Issue | Severity | Fix |
|---|---|---|---|
| D10-1 | `POST /admin/charges/:id/{payments,refunds}` and `/admin/charges/:id/adjustments` parsed the request body **before** checking authentication. Anonymous, forged-cookie, subscriber and receptionist callers got **400 VALIDATION_ERROR** instead of 401 or 403, which revealed the body schema. No data could be read or changed, because the service still refused the actor afterwards. `/approve` relied only on the service check. | Low | Added `requireFinancial(…)` route guards, so authentication and authorization run first. The service still checks the exact permission (installment vs full payment, discount vs waiver). File: `apps/server/src/modules/charges/routes.ts`. |

Reviewed with nothing to change: the cookie flags, scrypt hashing, no cookie cache (instant revocation), the `Origin`/`trustedOrigins` check, sign-out deleting the server row, ban and revoke deleting sessions, and staff grants read per request. The receptionist cannot escalate through Better Auth admin endpoints (this was covered before, and Day 10 adds impersonation).

## 9. Reproduce

One-time setup: `createdb workspace360_day10_test` (the E2E suite uses `workspace360_e2e_test`).

```bash
# from the repository root
npm run check && npm run check-types && npm run build && npm audit
npm test                                   # DB + all API suites, Day 10 included
cd apps/server
npx vitest run test/day10-auth.test.ts     # Day 10 API suite only
npx tsx test/lab/day10-evidence.ts         # prints the HTTP evidence in §6 and §7
npm run test:e2e -- day10                  # Day 10 Chrome E2E (stop `npm run dev` first)
npm run test:e2e                           # all Chrome E2E suites
```

## 10. Full quality run (2026-12-08)

| Check | Result |
|---|---|
| Database suites (`packages/db`) | 64/64 passed |
| API suites (`apps/server`, Day 10 included) | 186/186 passed (166 before + 20 Day 10) |
| Chrome E2E (sign-up, journeys, Day 10) | 34/34 passed (28 before + 6 Day 10) |
| Lint (`npm run check`) | 246 files, clean |
| TypeScript (`npm run check-types`) | 5/5 packages |
| Production build | web + server OK |
| `npm audit` | 0 vulnerabilities |

**Total: 284 automated tests passing.** Bookings, payments, subscriptions, attendance, QR and offline sync suites are unchanged and still pass.

## 11. Remaining limitations

- `Secure` was verified with an HTTPS **base URL** in-process. Real TLS termination is part of Phase 10 (no deployment without approval).
- The API rate limiter keeps its counts in memory (one process only). Better Auth's own limiter is on in production and off in tests.
- There is no MFA and no password-reset email yet. Neither is required by the PRD.
- The JWT lab is educational only and is not used for authentication.
