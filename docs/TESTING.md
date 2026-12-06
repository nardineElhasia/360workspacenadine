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

Last run: 14/14 passed, 4 consecutive runs (2026-12-06).

## Planned

API integration tests (Phase 3–6), Playwright E2E for RTL/LTR, light/dark, responsive and accessibility checks (Phase 7/9). Manual-only: real QR scanner hardware, real devices, usability with staff.
