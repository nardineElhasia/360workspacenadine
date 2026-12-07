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
| T16 | 2026-12-06 | API tests use a separate `workspace360_api_test` database | DB and API suites run in parallel under Turborepo without resetting each other |
| T17 | 2026-12-06 | No dev seed users with fixed passwords; `admin:create` script instead | Avoid known credentials in the repo; staff are created by an admin and auto-approved |
| T18 | 2026-12-06 | Phone/locale validated in Better Auth DB hooks as well as Zod routes | `/api/auth/update-user` would otherwise bypass route validation |
| T19 | 2026-12-06 | Renewal = new subscription row (`renewed_from_id`); live periods may not overlap (exclusion) instead of "one active per user" | Keeps each period's price snapshot and credits separate; allows paying a renewal in advance |
| T20 | 2026-12-06 | Ownership enforced with composite FKs (booking↔subscription, ledger↔booking, visit↔booking) | Cross-user misuse impossible even if a service has a bug |
| T21 | 2026-12-06 | Physical ERDs generated from PostgreSQL metadata; Mermaid sources + build script in `docs/diagrams` | Diagrams cannot drift from the real schema |
| T22 | 2026-12-06 | Capacity measured by peak concurrency | Exact for slot bookings with capacity > 1 |
| T23 | 2026-12-06 | Per-person booking overlap scoped to space type (product owner approved) | A subscriber at a desk can book a meeting room; no two desks/rooms at once |
| T24 | 2026-12-07 | Subscriber device = WebCrypto public key approved by admin, default limit 1 (setting) | Phishing-resistant QR binding without fingerprinting; honest about software-bound keys |
| T25 | 2026-12-07 | Explicit entry/exit at access points + append-only `access_events`, separate from visits | Direction never inferred; full history; door confirmation only from hardware |
| T26 | 2026-12-07 | Walk-ins as `guests` rows (no account), one owner per booking/visit (CHECK) | No fake accounts or placeholder passwords |
| T27 | 2026-12-07 | Rollover policy per plan credit type, default `none`, frozen in plan snapshot; idempotency keys on ledger | Plan edits never change past terms; renewals cannot double-credit |
| T28 | 2026-12-07 | Database job queue (SKIP LOCKED, lease, dedupe) instead of Redis/cron | No new service; safe with several workers and restarts |
| T29 | 2026-12-07 | Lifecycle and ledger-bound rules as triggers | Services cannot accidentally break invariants |
| T30 | 2026-12-07 | Delete unbound legacy QR tokens in the hardening migration | They live ≤ 30 s and cannot be bound to a device; no history is lost |
| T31 | 2026-12-07 | Diagram viewer embeds SVGs (base64) | Works offline from a single file |
| T32 | 2026-12-07 | A subscription activates when net payments reach its price (partial payments allowed, overpayment refused) | Manual cash/transfer flow; no separate "activate" step to forget |
| T33 | 2026-12-07 | Monthly credits of longer plans: a `renewal` entry per completed 30-day cycle (setting); unused credit stays until the period ends, then the rollover policy applies | Matches "credits renew monthly" without inventing a reset rule |
| T34 | 2026-12-07 | Suspension does not extend the period; cancellation forfeits remaining credits and cancels future confirmed bookings; money refunds are separate | Predictable rules; refunds stay an explicit admin decision |
| T37 | 2026-12-07 | Daily bookings cover the opening window of a local date; slot bookings align to `slot_minutes` from opening time | Same rule for availability and booking; all from data |
| T38 | 2026-12-07 | Guest day-pass amount entered by reception (requires `payment.record`); no fixed guest price yet | No approved guest price exists; the Daily plan (50 LYD) is the likely reference — to confirm with the product owner |
| T39 | 2026-12-07 | Reception may book the current slot (ends in future); subscribers only future starts | Walk-ins arrive mid-slot |
| T36 | 2026-12-07 | Receptionist financial permissions as per-user grants (`staff_permissions`), admins implicit; reuse role guard for admin-only management | Product owner request; immediate effect without session refresh; minimal schema |
| T35 | 2026-12-07 | Desk usage accepts a client `requestId` (ledger idempotency key) | A retried request never charges twice |
