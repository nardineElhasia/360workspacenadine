# Technical decisions

| # | Date | Decision | Why |
|---|---|---|---|
| T1 | 2026-12-06 | Keep the Better-T-Stack monorepo (Next.js, Hono, Drizzle, Better Auth, Turborepo) | Already working; no reason to replace |
| T2 | 2026-12-06 | Local Postgres.app 18 with `workspace360_dev` and `workspace360_test` | Existing install; tests never touch dev data |
| T3 | 2026-12-06 | Money as integer dirhams | Exact arithmetic; LYD has 3 decimals |
| T4 | 2026-12-06 | Capacity enforced by a trigger that locks the space row, plus a btree_gist exclusion constraint per user | Works for any capacity, survives concurrent requests and bugs in the API |
| T5 | 2026-12-06 | Append-only credit ledger, balance = sum, non-negative trigger | Auditable credits, no lost updates |
| T6 | 2026-12-06 | Plan snapshot (jsonb) stored on each subscription | Price/benefit history survives plan edits |
| T7 | 2026-12-06 | Booking policy columns on `space_types` instead of a separate policy table | One policy per type is all the decisions require; fewer joins |
| T8 | 2026-12-06 | Roles and permissions in code (Better Auth access control), not DB tables | Three fixed roles; least privilege reviewed in code |
| T9 | 2026-12-06 | Email + password login; phone stored but no SMS OTP | SMS is a paid service needing approval (D4 keeps phone) |
| T10 | 2026-12-06 | QR = random token, SHA-256 stored, single-use row, 30 s TTL | No personal data in QR, replay-proof by one atomic UPDATE |
| T11 | 2026-12-06 | Auth timestamps changed to `timestamptz`; auth schema edited by hand, not regenerated | The generator emits naive timestamps and would drop custom columns |
| T12 | 2026-12-06 | Session cookie `sameSite=lax` | Web and API are same-site (localhost dev, one domain in production) |
| T13 | 2026-12-06 | Vitest for unit/integration tests | Fast, ESM/TS native, works with the existing stack |
| T14 | 2026-12-06 | Migrations, generated env files and skill folders excluded from Biome | Generated or third-party; formatting would break checksums or diverge from upstream |
| T15 | 2026-12-06 | Fix to an applied migration ships as a new migration | Never rewrite applied migrations or reset dev data |
