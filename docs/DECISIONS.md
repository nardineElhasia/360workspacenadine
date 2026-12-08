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
| T40 | 2026-12-07 | Overtime tariff resolved by priority then specificity and frozen into the booking (`overtime_terms` JSON, immutable); no tariff seeded | The customer sees and accepts the exact terms before booking; later tariff edits never change past bookings; nothing is billed until the admin sets a rate |
| T41 | 2026-12-07 | Extension = extend the booking through the capacity trigger; billed from the original end at the frozen overtime rate | One capacity engine; overstay without capacity is detectable (`unauthorized_since`) |
| T42 | 2026-12-07 | Overtime computed from stored instants and server time (`billable = ceil(ms / unit) × unit`), not per-second rows | Restarts, closed browsers and client clocks cannot change the amount |
| T43 | 2026-12-07 | Receivables in `charges` + append-only `charge_adjustments`; payments may target a charge; one charge per overtime session (created even at 0) | Amount due separate from amount paid; corrections compensate, never rewrite |
| T44 | 2026-12-07 | Guest prices in setting `guests.policy`, null until set by the admin; replaces T38 (reception-entered amount) | "Do not fix the day pass at 50 LYD without approval" |
| T45 | 2026-12-07 | Staff permissions enum renamed `staff_permission` with attendance and charge permissions; admins implicit | One grant mechanism for financial and attendance rights |
| T46 | 2026-12-07 | Presence-time corrections only through `attendance_corrections` written in the same transaction (trigger check `created_at = now()`) | Database-level guarantee that every change has a reason and old value |
| T47 | 2026-12-07 | Offline operations keyed by client uuid; clean ones applied at `occurred_at`, doubtful ones to review | Idempotent re-send after device/server restarts; exit time stops billing at the real time |
| T48 | 2026-12-07 | Device API key header `X-Device-Key` (SHA-256 stored), offline uploads need device key + staff session | Distinguishes the approved terminal from the person operating it |
| T49 | 2026-12-07 | Daily bookings become `no_show` only after the day ends; slot bookings after start + grace | A desk day pass may be used any time that day |
| T50 | 2026-12-07 | In-app notifications: created (row, dedupe) → delivered (`delivered_at` on first fetch) → read; no external channel | No paid SMS/e-mail service without approval |
| T51 | 2026-12-07 | Guest prices in `guest_rates` (history, one active per scope, space > type > global) instead of settings; price snapshot via `charges.guest_rate_id` | Approved closure decision 1–2: admin-set, auditable history, past tickets unaffected |
| T52 | 2026-12-07 | Overtime cap mandatory (minutes and/or dirhams) in API and DB; first cap stops automatic billing → review, reception alert, visit kept open | Approved mandatory condition: no unbounded automatic billing, no fake exit, cap is not a waiver |
| T53 | 2026-12-07 | Discount ceiling per receptionist (`staff_discount_limits`, default 0) checked cumulatively under the charge lock; replaces `charges.maxStaffDiscountPercent` | Approved decision 6; prevents bypass by repeated or concurrent discounts |
| T54 | 2026-12-07 | `charges.unpaidPolicy` {graceDays, thresholdDirham, mode} + `debt_exemptions`; replaces `charges.blockEntryWhenUnpaid`; default `warn` | Approved decision 7; exit never blocked |
| T55 | 2026-12-07 | Open visits after closing are flagged (`visits.review_flagged_at`), never auto-closed; departure fixed by a correction that runs the real exit at the approved time | Approved decision 8; keeps the original record and the cap |
| T56 | 2026-12-07 | Guest anonymization in place (fixed name, null phone/email/notes) with a DB check and irreversibility trigger; dry run default; debtors retained and re-evaluated daily | Approved decision 9 and mandatory condition; keeps relational and financial integrity |
| T57 | 2026-12-07 | Phase 7 runs as a functional MVP with a temporary neutral look (shadcn `base-lyra` neutral tokens, existing Geist font, no logo, no motion work); the visual identity stays a separate step for the owner | Owner instruction: working screens now, identity and final design later |
| T58 | 2026-12-07 | Web calls the API through a Hono RPC client typed from the server routes (`hc<ApiRoutes>`, type-only import); bodies sent as JSON options because routes parse them with strict Zod inside handlers | Response shapes checked at compile time; no duplicated DTO types; server stays the single validation point |
| T59 | 2026-12-07 | Interface language in a `locale` cookie (default Arabic, RTL), read by the root layout for `lang`/`dir`; dictionaries per screen (`defineText`, Arabic must match every English key) | No flash of wrong direction; missing translations fail type-checking |
| T60 | 2026-12-07 | Page access is mirrored in the UI from the same role matrix (`packages/auth/permissions.ts`) plus `GET /me/permissions` grants; server checks stay authoritative | Hidden actions match what the server allows; grants change without re-login |
| T61 | 2026-12-07 | Receptionists register walk-in subscribers through Better Auth `admin/create-user` without a role (they hold `user:create`; choosing a role needs `user:set-role`), so the account starts `pending` | Keeps decision D8 (admin approval) while letting the desk capture details; tested |
| T62 | 2026-12-07 | A reception browser holds its scanner device key in local storage, entered by staff from the admin device screen (shown once) | `X-Device-Key` identifies the approved terminal (T48); the key never leaves that browser and can be rotated or revoked |
| T63 | 2026-12-07 | Biome `noJsxPropsBind` off for `apps/web` | React Compiler (`reactCompiler: true`) memoizes handlers; the rule would only add boilerplate |
| T64 | 2026-12-07 | `npm run dev:accounts -w server` creates one approved account per role with random passwords printed once (never stored); refuses `NODE_ENV=production` | Safe demo accounts without known passwords in the repository |
| T65 | 2026-12-08 | Phone numbers are Libyan mobiles only (091–095), accepted as 09XXXXXXXX, 9XXXXXXXX, +218/00218 forms, with separators or Arabic-Indic digits, and stored as `+2189[1-5]XXXXXXX`; one rule in `packages/auth/src/validation.ts` used by the API, sign-up/create-user hooks and the web forms, repeated as DB checks (`NOT VALID` so older rows are kept, new writes checked) | Reception and members reach people by Libyan mobile; one canonical form makes duplicates and search reliable |
| T66 | 2026-12-08 | Person names (members, staff, guests): letters in any script plus spaces, dots, hyphens and apostrophes, at least 2 letters, max 120, spaces collapsed; e-mail trimmed and lower-cased (max 254); password 10–128 and not only spaces; one error message per field | Rejects digits/markup in names and blank passwords without restricting Arabic or Latin names |
| T67 | 2026-12-08 | Reception scanner: at a two-way access point the server requires an explicit direction (unchanged QR policy); the desk screen now shows this as a field error on the direction control instead of a generic toast | Found in Chrome verification: scanning with the default "From the access point" always failed at bidirectional points |
| T68 | 2026-12-08 | The offline queue syncs automatically when the connection returns on the desk screen too, not only on the queue screen | Found in Chrome verification: operations stayed queued until staff opened the queue screen |
| T69 | 2026-12-08 | Phone prefixes kept at 091–095 (policy unchanged). Sources disagree: Wikipedia's Libya numbering page and dialing guides list 91/93 Al-Madar, 92/94 Libyana, 95 LTT. The ITU E.164 annex (2012) lists only 91, 92. One commercial guide adds 96 and omits 93. **Awaiting client confirmation with the regulator (GPTC/CITC) before any change** | Do not widen or narrow a business rule on unofficial sources |
