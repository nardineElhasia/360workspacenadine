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

## API integration suite (`apps/server/test/auth.test.ts`)

Runs the real Hono app + Better Auth in-process (`app.request`) against its own database `workspace360_api_test` (so it can run in parallel with the DB suite). Covers: health, JSON 404, security headers, 429 rate limit, sign-up → pending subscriber, injected `role`/`approvalStatus` refused, phone required/validated/normalized/unique, 401 anonymous, 403 pending/banned/wrong role, receptionist can list but not approve, approve → notification + audit + 409 on repeat, reject → approve, 404 unknown user, keyset pagination + filters, validation errors (limit, cursor, unknown fields).

One-time setup: `createdb workspace360_api_test`.

Last run: 19/19 passed (2026-12-06).

## Planned

API integration tests for Phases 4–6, Playwright E2E for RTL/LTR, light/dark, responsive and accessibility checks (Phase 7/9). Manual-only: real QR scanner hardware, real devices, usability with staff.
