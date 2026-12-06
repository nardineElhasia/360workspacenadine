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

## Requirements traceability

| Requirement | Database entities | API module | Interface | Status |
|---|---|---|---|---|
| D1 Flexible schedules per space type | `space_types` (mode, slot, min/max, advance), `system_settings.openingHours` | spaces, bookings | Admin space types | DB ✅ · API Phase 5 |
| D2 Admin-configured packages | `plans`, `plan_credits`, `subscriptions.plan_snapshot` | plans, subscriptions | Admin plans | DB ✅ · API Phase 4 |
| D3 QR + manual check-in | `qr_tokens`, `visits`, `devices` | access | Subscriber QR, reception desk, device simulator | DB ✅ · API Phase 6 |
| D4 Name, phone, email only | `user` | users | Sign-up, profile | ✅ Implemented |
| D5 Configurable cancellation deadline | `space_types.cancellation_deadline_minutes` | bookings | Booking list | DB ✅ · API Phase 5 |
| D6 Booking limits per plan | `plans.max_active_bookings`, `max_advance_days` | bookings | — | DB ✅ · API Phase 5 (F8) |
| D7 Reception walk-in bookings | `bookings.source/created_by`, capacity trigger | bookings, users | Reception | DB ✅ · API Phase 5 (F7) |
| D8 Self-registration + approval | `user.approval_status`, `notifications`, `audit_logs` | users, Better Auth | Sign-up, admin approvals | ✅ Implemented + tested |
| D9 Arabic and English | `user.locale`, `*_ar/*_en` columns | all | All screens | DB ✅ · UI Phase 7 |
| D10 Light and dark themes | — | — | Theme toggle | Partial (toggle exists) · Phase 7 |
| Payments and refunds | `payments` | subscriptions | Admin | DB ✅ · API Phase 4 |
| Meeting minutes / printing credits | `credit_ledger` | subscriptions | Reception usage | DB ✅ · API Phase 4 |
| Capacity, no double booking | trigger + exclusion constraints | bookings | — | DB ✅ tested |
| 15-minute expiry alert | `notifications`, `bookings_status_ends_idx` | jobs | In-app | Phase 8 |
| Reports and audit | `audit_logs`, `payments`, `visits`, `bookings` | reports | Admin | Phase 8 |
