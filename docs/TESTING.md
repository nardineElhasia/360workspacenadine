# Testing

| Command | What |
|---|---|
| `npm run check` | Biome/Ultracite lint + format |
| `npm run check-types` | TypeScript in all packages |
| `npm test` | Vitest suites (Turborepo `test` task) |
| `npm run build` | Production build of web and server |

## Database integrity suite (`packages/db/test/integrity.test.ts`)

Runs against `workspace360_test` only (refuses any database not ending in `_test`), recreates the schema and applies all migrations each run.

| Test | Verifies |
|---|---|
| Two simultaneous requests, capacity 1 | exactly one succeeds, other `23P01 bookings_capacity` |
| 6 users race for the last seat (capacity 3) | total stays 3 |
| Cancellation frees capacity | cancelled rows are not counted |
| Back-to-back slots | half-open periods do not collide |
| Inactive space | rejected |
| Same person, overlapping bookings | `bookings_no_user_overlap` |
| Invalid period | CHECK violation |
| One active subscription per user | unique violation |
| 4 concurrent usages of 10 credits by 4 | 2 succeed, balance 2, never negative |
| Ledger append-only | UPDATE/DELETE refused |
| QR concurrent redemption | exactly one of 5 scans succeeds |
| Expired QR | refused |
| One open visit per person | unique violation |
| Role/phone constraints | invalid role and duplicate phone refused |

Audit additions: overlapping live subscriptions refused, back-to-back renewal allowed, booking with someone else's subscription refused, booking charged once and only to its own subscription, peak-concurrency capacity, visit linked only to own booking.

Per-space-type overlap: same type refused, desk + room allowed, space type copied by trigger.

Last run: 21/21 passed, 3 consecutive runs (2026-12-06).

## Hardening suite (`packages/db/test/hardening.test.ts`, `workspace360_hardening_test`)

28 tests: capacity over the whole interval (10 concurrent requests for 3 seats → 3, partial/contained overlaps, adjacency, peak occupancy, cancel-vs-book race, concurrent reschedules, capacity reduction vs booking, lifecycle); guests (one owner, day pass, no subscription, overlap, merge); subscriber devices (limit 1 under concurrent approvals, configured limit, replacement, immediate revocation, foreign/pending device, replay, expiry); locations and access events (append-only, door once, one granted event per token, immutable visits); credits (restore once and bounded even concurrently, atomic cancel+restore, no restore on expired subscription, signs, single renewal, rollover validation).

## Upgrade suite (`packages/db/test/migration.test.ts`, `workspace360_migration_test`)

Applies the first 5 migrations, inserts legacy data, applies the rest: all migrations recorded, data preserved (ledger balance 240), only unbound QR tokens removed, new constraints and triggers present. The empty-database path is covered by every other suite.

DB package total: 53/53 passed; hardening suite stable over 3 runs (2026-12-07).

## Job suite (`apps/server/test/jobs.test.ts`, `workspace360_jobs_test`)

12 tests: dedupe, no double claim by concurrent workers, lease recovery after a crash, backoff then `dead`, scheduling per bucket and Tripoli date; idempotent effects (15-minute warning once, no-show/expire once, rollover into renewal once, lapse of unused carried credit, renewal reminder once, crashed-job retry); real deadlock retried by `withTransaction`.

## API integration suite (`apps/server/test/auth.test.ts`)

Runs the real Hono app + Better Auth in-process (`app.request`) against its own database `workspace360_api_test` (so it can run in parallel with the DB suite). Covers: health, JSON 404, security headers, 429 rate limit, sign-up → pending subscriber, injected `role`/`approvalStatus` refused, phone required/validated/normalized/unique, 401 anonymous, 403 pending/banned/wrong role, receptionist can list but not approve, approve → notification + audit + 409 on repeat, reject → approve, 404 unknown user, keyset pagination + filters, validation errors (limit, cursor, unknown fields).

One-time setup: `createdb workspace360_api_test` (and `workspace360_hardening_test`, `workspace360_migration_test`, `workspace360_jobs_test`, `workspace360_subscriptions_test`).

Hardening additions: Better Auth endpoints (receptionist cannot create an admin or set roles, staff-created subscribers stay pending, `update-user` cannot self-approve, ban revokes the session).

## Subscription suite (`apps/server/test/subscriptions.test.ts`, `workspace360_subscriptions_test`)

18 tests: plan permissions and rollover validation, inactive plans hidden, plan edits never change existing subscriptions; eligibility (pending/staff/inactive plan refused, receptionist 403); partial and full payment, overpayment and receptionist payment refused; 5 concurrent full payments → one activation, credits granted once; free plan; overlap 409; refund bound; 3 concurrent renewals → one; suspend/resume/cancel with forfeiture, future booking cancelled, audit trail; desk usage idempotent by `requestId`; 8 concurrent usages never below zero; adjustments (note required, admin only, bounded, audited); own subscriptions/ledger only; reception reads subscriptions not payments; malformed ids 404; monthly credit cycles once; unpaid expired periods cancelled.

Financial permissions (5 tests): none by default (payments, refunds, payment list, finance report 403; detail hides money); installment vs settling payment; revocation effective on the next request; bounded refunds and finance report when granted; escalation blocked (self-grant, receptionist managing grants, grants to subscribers/admins, unknown permission, direct DB insert by non-admin, grants dropped on role change); grant/revoke audited once.

## Booking suite (`apps/server/test/bookings.test.ts`, `workspace360_bookings_test`)

12 tests: space management permissions and schedule validation; availability per slot matches bookings (28 slots, daily 1); capacity reduction refused; meeting-minute charge; schedule rules (slot boundary, opening hours, max duration, past, advance window) → `BOOKING_RULE`; pending 403, no subscription 409; 5 simultaneous requests for the last place → 1 booking, 1 charge; same-type overlap refused, desk + room allowed; plan active-booking limit; insufficient credit leaves no booking; 3 concurrent cancellations → one, credit restored once, others' bookings 404; late owner cancellation refused, staff late cancellation per policy; reschedule atomic (original kept when target full), linked, balance unchanged; guests without accounts, duplicate phone 409, search, day pass needs `payment.record`, guest overlap; reception member booking, member payment refused, scoped lists. Stable over 3 runs.

Server total: 70/70 passed (23 auth + 12 jobs + 23 subscriptions + 12 bookings, 2026-12-07). Earlier: 58/58 passed (23 auth + 12 jobs + 23 subscriptions, 3 consecutive runs of the new suite, 2026-12-07).

## Planned

API integration tests for Phases 4–6, Playwright E2E for RTL/LTR, light/dark, responsive and accessibility checks (Phase 7/9). Manual-only: real QR scanner hardware, real devices, usability with staff.
