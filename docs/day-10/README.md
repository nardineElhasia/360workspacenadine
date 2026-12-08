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

---

# Cycle 2: desk dashboard, independent security review, secrets, XSS

## 12. Desk dashboard (`/reception/bookings`)

The existing dashboard and design are unchanged. Each state is shown by the shared `QueryView` component in `apps/web/src/components/app/ui.tsx`.

| State | How it looks | Chrome evidence (`test/e2e/day10-desk.e2e.ts`) |
|---|---|---|
| Loading | `data-state="loading"`, `aria-busy="true"`, `Skeleton` rows | Bookings response held back 2.5 s: the loading block and its skeletons are visible, then replaced by the row |
| Empty | `data-state="empty"`: "No bookings in this period." | `?date=2030-01-15` shows the empty message |
| Error | `role="alert"`: "The request could not be completed", plus **Try again** | Simulated HTTP 500: retried twice (3 requests), then the error shows. **Try again** loads the row and the error disappears. |
| Unauthorized | Redirect to `/login` | (a) Session expired in the database, then a filter change: the API answers 401 and the page goes to `/login`. (b) Tampered cookie, then a reload: `/login`. |

**Fixed (D10-4):** a 401 on a *data* request used to leave the error box on screen; only the session query sent the visitor to login. Now any 401, from a query or an action, re-checks the session, and the app gate redirects to `/login` (`apps/web/src/lib/query.ts`).

**URL state:** `date`, `days` (1/7/31) and `status` are kept in the URL, for example `/reception/bookings?date=2026-12-09&days=7&status=confirmed`. Invalid values fall back to the defaults. Refreshing restores the same inputs and rows, and the same link opened by an admin shows the same view. The admin subscriptions list also writes its `status` filter to the URL; before, it only read it. Updates use `history.replaceState`, so two quick changes cannot overwrite each other. A Chrome test caught that bug in the first version. Pagination on these screens is not in the URL: the desk list is a date range without pages, and the subscriptions list uses a cursor-based "Load more", whose cursor is not meant to be shared.

**Staff action persisted:** a receptionist cancels a booking from the dashboard. PostgreSQL then has `status = 'cancelled'` with the exact reason, and after a refresh the row still shows **Cancelled**.

## 13. Independent security review (OWASP Top 10:2025)

Method: read the code, grep for injection sinks, and probe live HTTP against a test database. Every confirmed finding was reproduced before the fix and has a regression test after it. Areas not tested are listed as not tested; they are not claimed to be secure.

| ID | OWASP | Finding | Severity | Evidence | Files | Decision | Verification |
|---|---|---|---|---|---|---|---|
| D10-1 | A01 | Charge actions read the body before checking the user (400 instead of 401/403) | Low | Cycle 1 matrix | `modules/charges/routes.ts` | Fixed (Cycle 1) | 81-route matrix |
| D10-2 | **A07** | **Sign-in brute-force limit bypassed by forging `X-Forwarded-For`.** Both limiters (Better Auth's sign-in limiter, 3 per 10 s, and the API limiter) and the audit IPs trusted the header blindly. | **Medium** | Before: 8 wrong passwords, each with a new `X-Forwarded-For`, gave `401 ×8` (no 429). With a fixed header: `401 ×3, then 429`. | `lib/rate-limit.ts`, `lib/request.ts`, `app.ts` | **Fixed:** the new `normalizeClientIp` middleware runs first and replaces the header with the trusted client address: the socket address by default, or the address appended by the last `TRUSTED_PROXY_HOPS` proxies (new env, default 0). | Real socket: forged header per attempt gives `401, 401, 401, 429, 429, 429`. Three API tests: forged chain, a trusted proxy, separate clients kept apart. |
| D10-3 | A02 | **The web app sent no security headers.** No clickjacking protection, `nosniff` or referrer policy, and it sent `X-Powered-By: Next.js`. | Medium | `next.config.ts` had no `headers()` | `apps/web/next.config.ts` | **Fixed:** `frame-ancestors 'none'` and `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, a `Permissions-Policy` that allows the camera on this origin only (reception scanner), HSTS in production, no `X-Powered-By` | Chrome test reads the `/login` response headers |
| D10-4 | A07 | An expired session mid-use showed an error instead of returning to login | Low | Code review: only the session query led to `/login` (`app-gate.tsx`) | `apps/web/src/lib/query.ts` | Fixed | Chrome: expired and tampered sessions both reach `/login` |
| D10-5 | A02 | `.gitignore` ignored `.env` and `.env*.local` but **not** `.env.production`, `.env.development` and similar | Low | `git check-ignore apps/server/.env.production`: not ignored | `.gitignore` | Fixed: `.env.*` ignored, `.env.schema` and `.env.example` kept | `git check-ignore`: `.env`, `.env.production` ignored; `.env.schema` tracked |
| D10-6 | A02 | The committed `.claude/settings.json` had no deny rules for env files | Low | File had hooks only | `.claude/settings.json` | Fixed: 25 deny rules (Read/Edit/Write of `.env`, `.env.local`, `.env.*.local`, `.env.development\|production\|test`, `*.pem`, `*.key`; `cat` of env files, `printenv`, `env`). `.env.schema` stays readable. | JSON validated |
| D10-7 | A07 | Sign-up with a registered email answers `422 USER_ALREADY_EXISTS`, which lets someone check whether an email has an account | Low | Probe | Better Auth | **Accepted:** the registration form must say the email is taken (PRD); the sign-up rate limit now cannot be bypassed (D10-2). Sign-in gives the same 401 for unknown email and wrong password. | Probe output |

**Checked with nothing to fix:**
- **A05 Injection:**
  - no `sql.raw`, `.unsafe`, `eval`, `new Function`, `child_process` or `dangerouslySetInnerHTML` in the app source;
  - the 3 raw `sql\`…\`` fragments interpolate only bound values or columns (Drizzle parameters);
  - both `ilike` searches escape `%`, `_` and `\` and are parameterized;
  - every body and query goes through Zod;
  - React escapes all text (XSS test, §15).
- **A01:** the CORS allow-list is one origin (a foreign `Origin` gets no `Access-Control-Allow-Origin`). Better Auth refuses sign-in and sign-out from a foreign `Origin` with 403 and no cookie. Own-resource routes are scoped by `userId` (existing suites: "others' bookings 404").
- **A02:**
  - the API sends Hono `secureHeaders` (HSTS, nosniff, frame options);
  - unknown errors return a generic `INTERNAL` without a stack trace;
  - `BETTER_AUTH_SECRET` must be at least 32 characters (varlock schema);
  - the body limit is 100 KB.
- **A07:** scrypt hashing, a minimum password length of 10 (`short` gives 400), HttpOnly/Secure/SameSite cookies, immediate revocation (Cycle 1).

**Not tested (no claim either way):** a full script `Content-Security-Policy` (Next.js inline scripts need nonces); TLS and proxy configuration in production (Phase 10); dependency supply chain beyond `npm audit`; denial of service beyond the rate limits.

## 14. Secrets check

| Check | Result |
|---|---|
| `.env` files ignored | ✅ `apps/server/.env` and `apps/web/.env` are ignored; `.env.production` and other variants are now ignored too (D10-5) |
| Example file | The project uses **varlock `.env.schema`** files as the committed template; there is no `.env.example`. All 3 schemas (`apps/server`, `apps/web`, `packages/db`) leave every sensitive key empty. Across **all history**, the only key that ever had a value is `NODE_ENV`. |
| `.claude/settings.json` blocks env access | ✅ after the fix (D10-6) |
| Tracked files | No tracked `.env`, `.pem`, `.key` or credentials files |
| All reachable history (48 commits, `git log --all -p`) | Regex scan for private keys, AWS, GitHub, OpenAI/Anthropic, Slack and Google keys, database URLs with passwords, `*SECRET/TOKEN/PASSWORD/API_KEY=` assignments, and JWTs. **One hit:** the JWT in this README (§7). It is a demo token signed with the public lab key `jwt-lab-secret-test-only`, not a credential. **No real secret found, so no rotation is needed.** |
| Test secrets | `test-secret-for-*-tests-only-…` strings in `apps/server/test/**` are throwaway values used only against `*_test` databases (the harness refuses any other database). |

`gitleaks` and `trufflehog` are not installed, so the scan is a deterministic regex pass. No values were printed. Git history was not rewritten.

## 15. XSS bonus

Bookings have no separate notes column. The booking free-text field that exists is the **cancellation reason**, which staff type on the desk dashboard and the member sees in "My bookings". The test uses that field instead of adding a new one, which would change the business requirements.

Note used: `<script>window.__xss = 1</script><img src="x" onerror="window.__xss = 2">`

| Check (Chrome, `workspace360_e2e_test`) | Result |
|---|---|
| Saved through the dashboard's cancel dialog | PostgreSQL holds the exact string; status is `cancelled` |
| Displayed as plain text | The member's booking card `innerText` contains the full string; 0 `<script>` and 0 `<img>` elements inside it |
| Script does not execute | `window.__xss` is `undefined` on the desk and member pages |
| Persists after a refresh | Same result after a reload of both pages |
| Booking functionality intact | Booking, reschedule, cancel and overtime journeys pass (`journeys.e2e.ts`) |

## 16. Cycle 2 quality run (2026-12-08)

| Check | Result |
|---|---|
| Database suites | 64/64 passed |
| API suites | 189/189 passed (186 + 3 for the `X-Forwarded-For` bypass) |
| Chrome E2E | 42 tests (34 + 7 desk dashboard + 1 security headers). Final full run: **40 passed, 2 failed**. |
| Lint / TypeScript / build / `npm audit` | 248 files clean / 5 of 5 / web and server OK / 0 vulnerabilities |

**About the 2 Chrome failures** (`journeys.e2e.ts`: "member reschedules the desk to another day" and "extends a booking in use"): both pass when run alone at 19:58 (21/21). After 23:00 Tripoli time they fail the **same way on unmodified `main`**, checked by stashing all Cycle 2 changes and rerunning. The cause is a time-of-day dependency in those older tests: for example, the extension runs past the test's 23:59 closing time. This is not a regression. It is recorded for a later test fix, and the tests were not weakened.

**Harness:** each Chrome file starts its own `next dev`. `stop()` now waits until port 3001 is free, so the next file does not start while the previous server is still shutting down. That race caused cascading `ERR_CONNECTION_REFUSED` and `kill ESRCH` failures in back-to-back runs on this machine, which was low on memory.

### Reproduce Cycle 2

```bash
createdb workspace360_day10_test                         # once
cd apps/server
npx vitest run test/day10-auth.test.ts                   # 23 API tests (Cycles 1 and 2)
npx tsx test/lab/day10-evidence.ts                       # HTTP evidence, including the brute-force line
npm run test:e2e -- day10-desk                           # 7 desk dashboard + XSS tests
npm run test:e2e -- day10.e2e                            # 7 auth + header tests
```
