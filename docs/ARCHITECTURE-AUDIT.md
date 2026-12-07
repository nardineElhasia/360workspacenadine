# Architecture and database audit — 2026-12-06

Scope: PRD (D1–D10), ARCHITECTURE/DATABASE/API/SECURITY docs, Drizzle schema, the 3 applied migrations, live PostgreSQL metadata (`workspace360_dev`), Better Auth config and the Phase 3 API. Diagrams: [diagrams/README.md](diagrams/README.md) (viewer: `diagrams/index.html`).

## Verification method

| Check | Result |
|---|---|
| Physical ERD vs database | Generated from `information_schema` + `pg_constraint` by `packages/db/src/erd.ts`, not drawn by hand: 18 tables, 29 foreign keys |
| Drizzle schema vs migrations | `drizzle-kit generate` → "No schema changes, nothing to migrate" after the fix migrations |
| Migrations vs database | `drizzle.__drizzle_migrations` = 5 on dev; test databases rebuilt from migrations on every run |
| Documentation vs implementation | Mismatches listed below (F10–F12) and corrected |
| Data preserved | Dev catalog seed intact after migration (4 plans, 5 plan credits, 3 space types, 13 spaces, 6 settings); no reset |

## Findings

| # | Severity | Finding | Resolution |
|---|---|---|---|
| F1 | High | A booking could reference **another person's** subscription (`bookings.subscription_id` had a plain FK). Credits of user A could pay for user B. | Fixed: composite FK `(subscription_id, user_id) → subscriptions(id, user_id)`. Test added. |
| F2 | High | A credit usage row could point to a booking of a **different subscription**, and the same booking could be **charged twice** (API retry, double click). | Fixed: composite FK `(booking_id, subscription_id) → bookings(id, subscription_id)` and partial unique `(booking_id, credit_type, reason)` for `usage`/`reversal`. Tests added. |
| F3 | High | "One **active** subscription per user" (partial unique) made renewal impossible without a gap: a paid renewal cannot be activated until the old one expires, and overlapping `pending_payment` / `suspended` rows were not prevented at all. No link between a renewal and its predecessor. | Fixed: exclusion constraint `subscriptions_no_overlap` on live periods (half-open, so back-to-back renewal is allowed) + `renewed_from_id` (unique self-FK). Tests added. |
| F4 | High | `bookings_no_user_overlap` forbids **any** two overlapping bookings of one person, across all spaces. A subscriber holding a desk for the day cannot book a meeting room inside that day (Ultimate includes 20 meeting hours). PRD acceptance 4 states the rule literally. | Fixed after product-owner confirmation: rule scoped per space type (migration `booking_overlap_per_space_type`; PRD acceptance 4 updated). Tests: same type refused, desk + room allowed. |
| F5 | Medium | Capacity trigger counted **every** overlapping booking, not peak concurrency: capacity 2 with 09–10 and 10–11 refused a 09–11 booking. | Fixed: trigger now computes peak concurrency at interval start points. Test added. |
| F6 | Medium | A visit could be linked to **another person's** booking. | Fixed: composite FK `visits(booking_id, user_id) → bookings(id, user_id)`. Test added. |
| F7 | Medium | PRD: receptionist "registers walk-ins (approved by reception)", but approval requires `user:update` (admin only) and staff-created subscribers start `pending`. | Planned (Phase 4/5): dedicated walk-in endpoint that creates and approves in one audited transaction, under a receptionist permission. |
| F8 | Medium | Plan limit "max active bookings" can be exceeded by two concurrent requests if checked without a lock. | Design rule for Phase 5: lock the subscription row (`FOR UPDATE`) before counting (shown in the booking sequence diagram). |
| F9 | Medium | Privacy: users with history cannot be deleted (`RESTRICT`), and there is no erasure procedure. | Documented: anonymize name, email and phone instead of deleting (Phase 9). History stays consistent. |
| F10 | Low | DATABASE.md still listed "one active subscription per user" and "conservative capacity count", and its hand-drawn ERD lacked newer columns. | Fixed: rules table updated; hand-drawn ERD replaced by the generated ones. |
| F11 | Low | `booking_status` has both `expired` and `no_show` without defined meaning. | Defined in the booking state diagram: `no_show` = never checked in; `expired` = end reached while still inside (after the 15-minute alert); `completed` = checked out. |
| F12 | Low | No index for a person's visit history; a QR row could show a device without a redemption time. | Fixed: index `visits_user_checked_in_idx`; CHECK `qr_tokens_redeemed_check`. |
| F13 | Low | `qr_tokens` grows by one row per 30 s per open QR screen. | Retention job (delete 7 days after expiry) stays planned for Phase 8; index on `expires_at` already exists. |
| F14 | Low | `updated_at` is bumped by the ORM only (raw SQL updates leave it stale). | Accepted: all writes go through Drizzle services. |
| F15 | Low | `btree_gist` objects live in `public`; IPs stored as `text`. | Accepted: harmless; `text` matches Better Auth. |
| F16 | Low | API did not map the new constraints (overlap, credit balance, FK). | Fixed: `SUBSCRIPTION_OVERLAP`, `INSUFFICIENT_CREDIT` → 409; FK violation `23503` → 409 `CONFLICT`. |

No Critical findings: nothing exploitable exists yet, because the subscription, booking and access APIs are not built. F1, F2 and F6 would have become exploitable in Phases 4–6.

Confirmed sound: integer dirhams; `timestamptz` everywhere with business timezone in settings; plan snapshot + price on each subscription (historical pricing); append-only ledger and audit (triggers); non-negative balance under concurrency (row lock); single-use hashed QR with 30 s TTL; one open visit per person; manual check-in recorded with staff id and method; approval gate and role guards (Phase 3 tests).

Migrations: `20261206172826_audit_integrity` and `20261206174215_booking_overlap_per_space_type` (column added nullable, backfilled, then NOT NULL) (generated + custom SQL for the exclusion constraint and trigger). Additive on existing data except dropping the superseded unique index and replacing three single-column FKs with stricter composite ones.

## Hardening review — 2026-12-07

Branch `feat/architecture-hardening`, migration `20261207094343_architecture_hardening`. Dev DB backed up (`pg_dump -Fc`) before migrating; 18 → 24 tables, existing data preserved.

| # | Weakness | Severity (before) | Resolution | Status |
|---|---|---|---|---|
| H1 | No subscriber-device model; QR not bound to a device | High | `subscriber_devices` (public key, approval, limit 1 by setting, revoke/replace, last used); QR FK to device + session; trigger rejects revoked/pending devices immediately | DB ✅ tested · API Phase 6 |
| H2 | Capacity checked against overlapping rows, not peak over the interval; capacity edits unguarded | High | `space_peak_occupancy()`; capacity-reduction/deactivation guard; lock order; transient-error retry | ✅ tested (10-way race, reschedule, cancel race, deadlock retry) |
| H3 | Entry/exit implicit; no event history | High | `access_points` with mode, `access_events` append-only with explicit direction, one granted event per token, door confirmation separate | DB ✅ tested · API Phase 6 · hardware pending |
| H4 | Walk-ins required fake accounts | Medium | `guests`; one owner per booking/visit (CHECK); guest day-pass payments; duplicate merge | DB ✅ tested · API Phase 5 |
| H5 | No credit rollover policy | Medium | `plan_credits.rollover` none/limited/full + validity; frozen in snapshot; idempotency keys | ✅ tested (job) |
| H6 | No job/notification idempotency | High | `jobs` queue (dedupe, SKIP LOCKED, lease, backoff, dead), `notifications.dedupe_key`, UTC + Africa/Tripoli scheduling | ✅ tested |
| H7 | Credit restoration unbounded | High | ledger reversal ≤ consumed, once, only on active/suspended subscription; late-cancellation policy per space type; rescheduling link | ✅ tested |
| H8 | No locations/zones | Low | `locations` site → floor → zone; spaces and access points attached | ✅ |
| H9 | Status transitions unguarded | Medium | transition triggers for bookings, subscriptions, visits; immutable owner/terms | ✅ tested |
| H10 | Ledger sign/reason unchecked | Medium | `credit_ledger_reason_sign` | ✅ tested |
| H11 | Better Auth admin endpoints untested for escalation | Medium | tests: receptionist cannot create admin/set role; no self-approval; ban → 401 | ✅ tested |

Remaining (none Critical or High at the DB level): APIs for subscriptions, bookings, devices, guests and access (Phases 4–6, Medium until built); WebCrypto signature verification (Phase 6); visit auto-close, guest anonymization and notification retention jobs (Phase 8, Low); real door hardware (hardware-dependent, Low); in-memory rate limiter (Low, single process).

## Requirements traceability

Status: ✅ implemented and tested · 🟦 partial (server tested, UI/report planned) · ☐ planned · 🟧 hardware-dependent.

| Requirement | Entities | Rules (DB) | Endpoints | UI | Tests | Status |
|---|---|---|---|---|---|---|
| D1 Flexible schedules | `space_types`, `system_settings` | slot/min/max checks | `/spaces/*`, `/admin/spaces/*`, `/bookings` | Admin space types (Ph 7) | integrity, bookings | ✅ API · UI Ph 7 |
| D2 Admin packages, rollover | `plans`, `plan_credits`, `subscriptions.plan_snapshot` | rollover check, immutable terms, no overlap | `/plans`, `/admin/plans`, `/admin/subscriptions/*` | Admin plans (Ph 7) | hardening, jobs, subscriptions | ✅ API · UI Ph 7 |
| D3 QR + manual entry/exit | `subscriber_devices`, `qr_tokens`, `access_points`, `access_events`, `visits`, `devices` | device limit, replay/expiry, append-only, one open visit | `/me/devices`, `/access/*`, `/reception/entry|exit`, `/admin/devices/*` | My QR, reception (Ph 7) | integrity, hardening, attendance | ✅ API · 🟧 real door |
| D4 Minimal personal data | `user`, `guests` | phone unique, guest phone unique (live) | users | Sign-up, profile | auth | ✅ |
| D5 Cancellation deadline | `space_types` (deadline, late restore) | reversal bounded, once | `/bookings/:id/cancel`, `/reception/bookings/:id/cancel` | Booking list (Ph 7) | hardening, bookings | ✅ API · UI Ph 7 |
| D6 Booking limits | `plans.max_active_bookings`, `max_advance_days` (snapshot) | service, under user + subscription locks | `/bookings` | — | bookings | ✅ API |
| D7 Walk-ins | `guests`, `bookings.guest_id`, `charges`, `guest_rates` | one owner, guest overlap, charge balance | `/reception/guests`, `/reception/bookings` | Reception (Ph 7) | hardening, bookings, attendance | ✅ API · price set by admin · UI Ph 7 |
| D8 Registration + approval | `user`, `notifications`, `audit_logs` | role/approval checks, hooks | `/admin/users/*`, Better Auth | Sign-up, approvals | auth (23) | ✅ |
| D9 Arabic/English | `user.locale`, `*_ar/*_en` | locale check | all | All screens | — | 🟦 UI Ph 7 |
| D10 Light/dark | — | — | — | Theme toggle | — | 🟦 Ph 7 |
| Capacity, no double booking | `bookings`, `spaces` | peak occupancy trigger, exclusions, capacity guard | `/bookings`, `/reception/bookings`, `/spaces/availability` | — | integrity, hardening, bookings | ✅ |
| Credits never negative | `credit_ledger` | balance guard, sign, idempotency | `/admin/subscriptions/:id/usage`, `/adjustments` | Credits (Ph 7) | integrity, hardening, subscriptions | ✅ API · UI Ph 7 |
| Expiry alerts, renewals, no-shows | `jobs`, `notifications` | dedupe keys, lease | worker (internal) | In-app | jobs (12) | ✅ jobs · UI Ph 8 |
| Receptionist financial permissions | `staff_permissions`, `audit_logs` | grantee/grantor trigger, role-change drop | `/admin/staff/:id/permissions/*`, payments, refunds, `/admin/reports/finance` | Admin staff screen (Ph 7) | subscriptions (5 permission tests) | ✅ API · UI Ph 7 |
| Reports and audit | `audit_logs`, `payments`, `charges`, `overtime_sessions` | append-only | `/admin/reports/finance`, `/admin/overtime/report` | Admin (Ph 7/8) | subscriptions, attendance | 🟦 (audit viewer Ph 8) |
| Locations and zones | `locations`, `access_points`, `spaces.location_id` | parent check | `/admin/devices/locations`, `/access-points`, `/reception/occupancy` | Admin (Ph 7) | hardening, attendance | ✅ API · UI Ph 7 |
| Building vs space presence | `visits`, `bookings.checked_in_at/checked_out_at` | one open visit, transition guard, correction-only edits | `/bookings/:id/check-in|check-out`, `/reception/bookings/:id/*` | Subscriber, reception (Ph 7) | attendance | ✅ API |
| Smart overtime billing | `overtime_policies`, `overtime_sessions`, `bookings.overtime_terms`, `charges` | frozen terms, one session and one charge per booking, review at cap | `/spaces/:id/overtime-terms`, `/bookings/:id/extend`, `/me/attendance`, `/admin/overtime/*`, jobs | Live counter (Ph 7) | attendance (11), overtime (DB) | ✅ API · UI Ph 7 |
| Charges, discounts, waivers | `charges`, `charge_adjustments`, `payments.charge_id` | paid ≤ due, append-only adjustments, review approval | `/admin/charges/*`, `/me/charges` | Reception, admin (Ph 7) | attendance, overtime (DB) | ✅ API |
| Attendance corrections | `attendance_corrections`, `staff_permissions` | same-transaction correction, reason, append-only | `/reception/attendance/corrections*` | Reception, admin (Ph 7) | attendance (2), overtime (DB) | ✅ API |
| Offline reception queue | `offline_operations`, `devices` | idempotent id, review once | `/reception/offline/*` | Reception device (Ph 7) | attendance (4) | ✅ API · client queue Ph 7 |
| C1 Guest day pass tariff | `guest_rates` (day_pass), `charges.guest_rate_id` | one active per scope, immutable history | `/admin/guest-rates*`, `/reception/bookings` | Admin tariffs, reception (Ph 7) | attendance closure, bookings, overtime (DB) | ✅ API · UI Ph 7 |
| C2 Guest room tariff | `guest_rates` (room_fee, unit, space/type) | unit required, space > type > global | `/reception/guest-quote`, `/reception/bookings` | Reception quote (Ph 7) | attendance closure | ✅ API · UI Ph 7 |
| C3 Overtime tariff priority | `overtime_policies` | priority, scope | `/admin/overtime/policies`, `/spaces/:id/overtime-terms` | Admin, booking (Ph 7) | attendance closure | ✅ API |
| C4 Overtime unit + explanation | `overtime_policies.unit_minutes` 1–240 | check | `/spaces/:id/overtime-terms` (`explanation`, `serverTime`) | Booking (Ph 7) | attendance | ✅ API |
| C5 Mandatory cap | `overtime_policies` caps, `overtime_sessions`, `charges.requires_review`, notifications | `overtime_policies_cap_required`, `payments_charge_review` | jobs, `/admin/charges/:id` (`overtimeReview`), `/approve`, `/adjustments` | Reception alerts, admin review (Ph 7) | attendance closure, overtime (DB) | ✅ API |
| C6 Discount ceilings | `staff_discount_limits`, `charge_adjustments`, `audit_logs` | grantee/grantor trigger, 0–100 | `/admin/staff/:id/discount-limit`, `/admin/charges/:id/adjustments` | Admin staff screen (Ph 7) | attendance closure, overtime (DB) | ✅ API |
| C7 Unpaid-charges policy | settings `charges.unpaidPolicy`, `debt_exemptions` | — (service, read per request) | `/me/charges` (`standing`), `/admin/users/:id/standing`, `/admin/debt-exemptions*`, `/bookings`, entry | Subscriber banner, reception (Ph 7) | attendance closure | ✅ API |
| C8 Open visits at closing | `visits.review_flagged_at`, notifications | flag once | `/reception/open-visits?flagged=true`, `/reception/attendance/corrections` | Reception review (Ph 7) | attendance closure, overtime (DB) | ✅ API |
| C9 Guest retention | `guests.anonymized_at` | anonymized check, irreversible trigger | `/admin/privacy/guests`, `/admin/privacy/guests/anonymize`, `daily.guest-privacy` | Admin privacy (Ph 7) | attendance closure, overtime (DB) | ✅ API |
