# Progress

Last update: 2026-12-07

| Phase | Status | Notes |
|---|---|---|
| 1 Foundation audit | ✅ Done | Lint/types/build clean, Lefthook installed, scope renamed (commit 59baff0) |
| 2 Architecture and database | ✅ Done | 18 tables, 3 migrations, seed, 14 DB integrity tests passing |
| 3 Authentication and authorization | ✅ Done | Approval gate, role guards, admin approval API, 19 API tests |
| Audit Architecture and database | ✅ Done | 16 findings (0 critical), 10 fixed, 2 migrations, 20 diagrams rendered to SVG |
| Hardening Architecture and database | ✅ Done | 18 → 24 tables, migration `architecture_hardening`, job queue + worker, 53 DB + 35 server tests, 29 diagrams in a self-contained viewer |
| 4 Subscription management | ✅ Done | Plans API, subscription lifecycle, payments/refunds, credits (grant, cycles, usage, adjustments), self-service, 18 API tests |
| 4b Receptionist financial permissions | ✅ Done | Per-user grants, admin-managed, immediate, audited; UI in Phase 7 admin staff screen |
| 5 Space and booking engine | ✅ Done | Spaces/types admin, availability, member and reception bookings, guests and day passes, cancellation with bounded restoration, atomic reschedule, 12 API tests |
| 6 Attendance, access control and overtime billing | ✅ Done | 25 → 31 tables, 2 migrations, QR/manual/offline attendance, overtime tariffs, sessions and charges, corrections, 7 new staff permissions, 41 diagrams |
| 6 closure (quality gate) | ✅ Done | 9 approved decisions: guest tariffs with history, mandatory overtime cap, per-staff discount ceilings, unpaid-charges policy, closing review of open visits, guest anonymization; 31 → 34 tables, migration `phase6_closure`; DB 62, server 101 tests |
| 7 Interface (functional MVP) | ✅ Functional screens done | 28 screens (member 8, reception 7, admin 13) plus sign-in/sign-up wired to the real API: Arabic/English, RTL/LTR, light/dark, phone/tablet/desktop, loading/empty/error/offline states, role and grant gating; 6 read endpoints; DB 64, server 166, browser E2E 28 (functionally closed 2026-12-08). **Visual identity, logo, final design and motion are deferred** (owner instruction, T57) |
| Day 10 Authentication and security review | ✅ Done | Auth reviewed and verified over real HTTP; all 81 staff routes locked (401/403 matrix generated from the router); 1 low issue fixed (charge actions validated the body before auth); JWT tamper lab (test-only); +20 API, +6 Chrome tests; DB 64, server 186, E2E 34. `docs/day-10/README.md` |
| Day 10 cycle 2: dashboard and security review | ✅ Done | Desk dashboard: 4 states verified in Chrome, filters in the URL, staff action persisted; OWASP A01/A02/A05/A07 review: 6 findings fixed (sign-in brute-force limit bypassed via `X-Forwarded-For` (Medium), no web security headers (Medium), 401 mid-session, `.env.*` not ignored, no Claude deny rules), 1 accepted (sign-up email enumeration); secrets scan of all 48 commits clean; XSS bonus passes. DB 64, server 189, E2E 42 (40 in the final run, 2 failing only at night). `docs/day-10/README.md` §12–16 |
| 8 Notifications and reporting | ☐ | |
| 9 Final quality audit | ☐ | |
| 10 Production readiness | ☐ | No deployment without approval |

## Phase 3 checklist

- [x] Sign-up form collects phone; new accounts start `pending`
- [x] Block business endpoints for pending/rejected/banned users (403)
- [x] Admin approve/reject endpoints + notification + audit log
- [x] Permission middleware for Hono routes; `/api/v1/health`
- [x] Bootstrap first admin (`npm run admin:create -w server`); staff accounts via Better Auth `admin/create-user` (auto-approved)
- [x] Rate limiting, CORS methods (PATCH/DELETE), error format
- [x] Auth/authorization integration tests (19)
- [ ] Dev seed users with fixed credentials: not added (would put known passwords in the repo); use `admin:create`

## Known open items

- `@emnapi/runtime` extraneous in node_modules (harmless; `npm prune` clears it).
- API rate limiter is in-memory (single server process); move to a shared store if the server is ever scaled out.
- Client IP for limits and audit: `TRUSTED_PROXY_HOPS` (default 0) must match the reverse proxies in production (Phase 10).
- Two older Chrome journeys (reschedule, extend) fail after 23:00 Tripoli time (time-of-day dependency in the tests; fix pending).
- No full script Content-Security-Policy yet (needs Next.js nonces); `frame-ancestors 'none'` is set.
- Real doors/turnstiles/scanners not tested (simulator only); `door-confirmed` exists for verified hardware.
- Closing time never auto-exits (approved): open visits are flagged for review; staff record the departure.
- Guest anonymization runs in `dry_run` mode until the admin sets `retention.guestAnonymization` to `apply` (irreversible; never run on real data without approval).
- Reception offline queue client (IndexedDB) implemented on `/reception/offline`; not yet exercised end to end in a browser with a real device key.
- Demo accounts: `npm run dev:accounts -w server` (development only).
- Sign-up form hardened (all six states, in-form messages, retry, server Zod gate) with a browser E2E suite; living design in `docs/design.md`.
- Course design doc (`docs/day-08/...`) is the submitted version; `docs/ARCHITECTURE.md` is the living one.
- Validation pass (T65–T66): Libyan mobile numbers only, letter-only names, normalized e-mail, non-blank passwords — API, auth hooks, web forms and DB checks. The old dev user with phone `77373737` predates the rule (kept; must be corrected before it can be edited).
- Phase 7 final verification (2026-12-08):
  - Day 09 report in `docs/day-09/`;
  - Chrome E2E extended to 24 tests (QR chain with the reception scanner simulator, offline sync, admin catalog, subscription installments and refund, permission revoke/grant, booking field errors and 409, reschedule and cancel);
  - two desk bugs fixed (T67 direction field error, T68 auto-sync on the desk screen) and one validation gap fixed (tatweel-only names);
  - screen audit clean.
  - Not driven in Chrome (verified via API on PostgreSQL): overtime counter and cap, attendance corrections, discounts, extension (closed below).
  - Phone prefix list awaits client confirmation (T69).
  - Real hardware not tested.
- Phase 7 closure (2026-12-08): overtime live counter, cost and cap; attendance correction and recalculation; discounts and reception limits; extension accepted and refused, all driven in Chrome against PostgreSQL with controlled test time (4 tests, no application defect found). Totals: DB 64, server 166, browser E2E 28, lint 242 files, types 5/5, build OK, `npm audit` 0. **Phase 7 is functionally closed.** Field integration with real scanners, doors and turnstiles stays a separate, unapproved item (simulator only).

