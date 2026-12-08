# Database

PostgreSQL 18 (local: Postgres.app) · Drizzle ORM 1.0-rc · migrations in `packages/db/src/migrations` (versioned, never `db:push`).

| Database | Use |
|---|---|
| `workspace360_dev` | Development (`DATABASE_URL` in `apps/server/.env`) |
| `workspace360_test` | DB integrity tests; reset by the suite on every run |
| `workspace360_api_test` | API integration tests; reset by the suite on every run |
| `workspace360_hardening_test` · `workspace360_jobs_test` · `workspace360_migration_test` · `workspace360_subscriptions_test` · `workspace360_bookings_test` · `workspace360_attendance_test` · `workspace360_overtime_test` | Hardening, job-queue and upgrade suites; reset on every run |

Commands: `npm run db:generate -- --name=<change>` · `npm run db:migrate` · `npm run db:seed` (idempotent) · `npm test`.

## Conventions

- `timestamptz` everywhere; business timezone is the `timezone` setting (`Africa/Tripoli`).
- Money is integer **dirhams** (1 LYD = 1000 dirhams): no floating point.
- Bilingual labels: `name_ar` / `name_en`. Notification text is rendered from `type` + `data`.
- History is preserved: foreign keys to users, spaces, plans and subscriptions are `RESTRICT`; deactivate instead of delete. Sessions, accounts, QR tokens and notifications cascade with their user.
- `credit_ledger`, `audit_logs`, `charge_adjustments` and `attendance_corrections` are append-only (triggers reject UPDATE/DELETE); `charges`, `overtime_sessions` and `offline_operations` cannot be deleted.

## ERD

The hand-drawn ERD that used to live here drifted from the schema, so it has been replaced by diagrams generated from PostgreSQL metadata:
[physical overview and per-domain ERDs](diagrams/README.md#physical-erd-overview) (`npm run db:erd -w @360workspacenadine/db`), plus [conceptual](diagrams/README.md#conceptual-erd) and [logical](diagrams/README.md#logical-erd) ERDs.

Tables (25): `user`, `session`, `account`, `verification` (Better Auth) · `plans`, `plan_credits`, `space_types`, `spaces` · `locations`, `access_points` · `subscriptions`, `payments`, `credit_ledger` · `bookings` · `guests` · `devices`, `subscriber_devices`, `qr_tokens`, `visits`, `access_events` · `notifications`, `audit_logs`, `system_settings`, `jobs`, `staff_permissions`.

## Integrity rules enforced by the database

| Rule | Mechanism |
|---|---|
| Space capacity never exceeded | `bookings_capacity_guard` trigger locks the space row (`FOR UPDATE`) and compares the **peak concurrency** of active bookings during the requested period with capacity → `23P01 bookings_capacity` |
| Inactive space not bookable | same trigger → `23514 bookings_space_active` |
| One person, no overlapping active bookings **of the same space type** | exclusion constraint `bookings_no_user_overlap (user_id, space_type_id, tstzrange [))`; `space_type_id` filled by trigger `bookings_space_type_fill`, guarded by composite FK `bookings_space_type_fkey` |
| Valid periods | CHECK `ends_at > starts_at` on bookings and subscriptions |
| One live subscription period per person | exclusion constraint `subscriptions_no_overlap` on `pending_payment/active/suspended` periods (a renewal may start exactly at the previous `ends_at`) |
| Renewal chain | `subscriptions.renewed_from_id` self-FK, unique (one successor) |
| A booking uses only the booker's own subscription | composite FK `bookings_subscription_user_fkey (subscription_id, user_id)` |
| Credit usage tied to the booking's own subscription | composite FK `credit_ledger_booking_subscription_fkey (booking_id, subscription_id)` |
| A booking is charged / reversed at most once per credit type | partial unique index `credit_ledger_booking_once_idx` |
| A visit links only to the visitor's own booking | composite FK `visits_booking_user_fkey (booking_id, user_id)` |
| QR redeemed by a device only when redeemed | CHECK `qr_tokens_redeemed_check` |
| Credit balance ≥ 0 | `credit_ledger_balance_guard` trigger locks the subscription row |
| One open visit per person | partial unique index `visits_one_open_per_user_idx` |
| QR token single use | `UPDATE … WHERE redeemed_at IS NULL AND expires_at > now() RETURNING` |
| Enumerated values | Postgres enums + CHECKs on `user.role/approval_status/locale` |
| Capacity over the whole interval | `space_peak_occupancy()` computes the peak at every booking start inside the period; capacity reductions/deactivation under future bookings refused (`spaces_capacity_below_bookings`, `spaces_has_active_bookings`) |
| Lifecycles | triggers `bookings_transition_guard`, `subscriptions_transition_guard`, `visits_transition_guard` (allowed transitions only; owner, terms and closed visits immutable) |
| Exactly one owner | CHECK `num_nonnulls(user_id, guest_id) = 1` on bookings and visits; guest bookings cannot use a subscription; payments target exactly one of subscription / booking |
| Guests | exclusion `bookings_no_guest_overlap`; one live record per phone; merge via `merged_into_id` |
| Subscriber devices | limit from setting `access.maxSubscriberDevices` (default 1, user row locked); revoked is final; QR token FK `(subscriber_device_id, user_id)`; trigger refuses tokens for inactive devices, replays and expired tokens |
| Access events | append-only (only `door_confirmed_at` may be set once); one granted event per QR token; explicit `direction` |
| Ledger | reason/sign rules; a reversal needs a booking, is capped by what it consumed and only on an active/suspended subscription; `idempotency_key` unique (grants, rollover, expiry) |
| Locations | site at the root, floors/zones below (`locations_parent_check`) |
| Jobs | `dedupe_key` unique; running ⇔ lease (`jobs_lease_check`); claimed with `FOR UPDATE SKIP LOCKED` |
| Notifications | `dedupe_key` unique (a reminder is sent once) |
| Overtime | `bookings.overtime_terms` immutable; `original_ends_at` set once; checked-in bookings may only be extended; `overtime_sessions` one per booking, terms frozen, `running → closed/review` once (`overtime_sessions_guard`), no delete |
| Charges | amount and owner immutable (`charges_guard`), no delete; one charge per overtime session (unique); `charge_balance(id)`; payments bounded (`payments_charge_bound`), review charges unpaid until approved (`payments_charge_review`); adjustments append-only, signed (`kind_sign_check`), never below paid (`charge_adjustments_bound`), idempotency key unique |
| Attendance corrections | append-only; reason ≥ 3 chars; visit and booking presence times change only with a correction row in the same transaction (`attendance_correction_required`, `visits_immutable`); check-out ≥ check-in |
| Offline operations | client uuid PK (idempotent); `review` needs a reason; only a review decision may be written, once (`offline_operations_immutable`); no delete |
| Staff financial permissions | PK `(user_id, permission)`; trigger `staff_permissions_guard` (grantee receptionist, grantor admin); `user_role_change_drops_staff_permissions` |
| Guest tariffs (`guest_rates`) | kind `day_pass`/`room_fee`, room fee ⇔ `unit_minutes` 1–1440, price ≥ 0, space XOR type (or global); one active tariff per scope (partial unique index); only `retired_at` may be set, once (`guest_rates_immutable`); no delete; `charges.guest_rate_id` records the source |
| Overtime caps | `overtime_policies_cap_required`: at least one of `auto_charge_cap_dirham`, `auto_charge_cap_minutes`; unit 1–240 |
| Discount ceilings (`staff_discount_limits`) | PK user; 0–100 %; grantee receptionist (`staff_discount_limits_grantee`), set by an admin (`staff_permissions_grantor`) |
| Debt exemptions (`debt_exemptions`) | PK user; reason ≥ 3 chars; optional `expires_at` |
| Closing review | `visits.review_flagged_at` set once (`visits_immutable`) |
| Anonymized guests | `guests_anonymized_check` (no phone/email/notes, fixed name); `guests_anonymized_immutable` (irreversible) |

Lock order (avoids deadlocks): user → subscription → space → booking rows; transient errors (40001/40P01) are retried by `withTransaction`.

Migrations: `initial_schema` → `booking_integrity` → `booking_capacity_invalid_period` → `audit_integrity` → `booking_overlap_per_space_type` (2026-12-06 audit) → `architecture_hardening` (2026-12-07, see [ARCHITECTURE-AUDIT.md](ARCHITECTURE-AUDIT.md)) → `staff_financial_permissions` (additive) → `staff_permission_enum` (rename `financial_permission` → `staff_permission`, 7 new values) → `attendance_overtime_billing` (6 tables, booking/payment/notification columns, triggers; additive) → `phase6_closure` (3 tables, 4 columns, cap and anonymization checks, 4 triggers; additive). Dev was backed up (`pg_dump -Fc`) before each Phase 6 migration; 34 tables, 10 migrations, no drift.

`architecture_hardening` is additive except one deliberate step: unbound QR tokens (≤ 30 s credentials with no device) are deleted before `subscriber_device_id` becomes NOT NULL. It is tested by `migration.test.ts` (upgrade from the 5-migration schema with data, and from an empty database).

**Recovery:** before migrating dev, take `pg_dump -Fc workspace360_dev > backup.dump`; to roll back, `pg_restore -c -d workspace360_dev backup.dump`. Migrations are forward-only; a fix ships as a new migration.

Users are never hard-deleted while they have subscriptions, bookings, payments or visits (`ON DELETE RESTRICT`); erasure requests are handled by anonymizing name/email/phone (planned, Phase 9).

## Phone check on existing rows (`NOT VALID`)

`user_phone_libyan_mobile_check` and `guests_phone_libyan_mobile_check` (`^\+2189[1-5][0-9]{7}$`) were added `NOT VALID` (migration `20261208093518_libyan_phone`). Every insert and every update of a row is checked. Rows that existed before are not rewritten.

- **Known legacy row (dev only):** one approved subscriber with phone `77373737`. It is not deleted, and no number is invented for it.
- **Effect:** any update of that row (approve, ban, rename, role change) is refused with HTTP 409 `CONFLICT` until its phone is corrected. Reading it, signing in with it and its existing bookings are unaffected.
- **Correction:** obtain the person's real Libyan mobile. Then either the person changes it from the profile (`PATCH /me`, the new value is checked), or an admin sets it through `POST /api/auth/admin/update-user`.
- **Find remaining rows:**
  `select id from "user" where phone !~ '^\+2189[1-5][0-9]{7}$'` (same for `guests` where `phone is not null`).
- **When none remain:** add a new migration `ALTER TABLE "user" VALIDATE CONSTRAINT user_phone_libyan_mobile_check;` and the same for `guests`. Never edit the applied migration.

## Retention

Settings-driven. QR tokens: deleted `retention.qrTokenDays` (7) after expiry — **implemented** (`daily.qr-cleanup` job) · guests: anonymized after `retention.guestInactiveMonths` (24) without activity — **implemented** (`daily.guest-privacy`, mode `retention.guestAnonymization`, default `dry_run`; manual run `POST /admin/privacy/guests/anonymize {confirm: true}`) · notifications: 180 days — planned (Phase 8) · sessions: Better Auth expiry · bookings, visits, access events, payments, ledger, audit: kept.

Guest anonymization clears name (→ `Anonymized guest`), phone, email and notes; ids, bookings, visits, charges and payments stay, so financial and relational integrity is unchanged. Guests with unpaid charges, charges in review, offline operations in review or pending financial corrections are retained with their reasons and re-evaluated every day; once settled they are anonymized on the next run. Personal data review: JSON columns hold no guest names or phones (notification and audit payloads carry ids and amounts; the anonymization audit stores ids and reasons only); backups made before anonymization still contain the old values and must expire under the backup retention policy (Phase 10).
