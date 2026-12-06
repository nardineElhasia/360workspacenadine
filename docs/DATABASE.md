# Database

PostgreSQL 18 (local: Postgres.app) · Drizzle ORM 1.0-rc · migrations in `packages/db/src/migrations` (versioned, never `db:push`).

| Database | Use |
|---|---|
| `workspace360_dev` | Development (`DATABASE_URL` in `apps/server/.env`) |
| `workspace360_test` | DB integrity tests; reset by the suite on every run |
| `workspace360_api_test` | API integration tests; reset by the suite on every run |

Commands: `npm run db:generate -- --name=<change>` · `npm run db:migrate` · `npm run db:seed` (idempotent) · `npm test`.

## Conventions

- `timestamptz` everywhere; business timezone is the `timezone` setting (`Africa/Tripoli`).
- Money is integer **dirhams** (1 LYD = 1000 dirhams): no floating point.
- Bilingual labels: `name_ar` / `name_en`. Notification text is rendered from `type` + `data`.
- History is preserved: foreign keys to users, spaces, plans and subscriptions are `RESTRICT`; deactivate instead of delete. Sessions, accounts, QR tokens and notifications cascade with their user.
- `credit_ledger` and `audit_logs` are append-only (triggers reject UPDATE/DELETE).

## ERD

The hand-drawn ERD that used to live here drifted from the schema, so it has been replaced by diagrams generated from PostgreSQL metadata:
[physical overview and per-domain ERDs](diagrams/README.md#physical-erd-overview) (`npm run db:erd -w @360workspacenadine/db`), plus [conceptual](diagrams/README.md#conceptual-erd) and [logical](diagrams/README.md#logical-erd) ERDs.

Tables (18): `user`, `session`, `account`, `verification` (Better Auth) · `plans`, `plan_credits`, `space_types`, `spaces` · `subscriptions`, `payments`, `credit_ledger` · `bookings` · `devices`, `qr_tokens`, `visits` · `notifications`, `audit_logs`, `system_settings`.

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

Migrations: `initial_schema` → `booking_integrity` → `booking_capacity_invalid_period` → `audit_integrity` → `booking_overlap_per_space_type` (2026-12-06 architecture audit, see [ARCHITECTURE-AUDIT.md](ARCHITECTURE-AUDIT.md)).

Users are never hard-deleted while they have subscriptions, bookings, payments or visits (`ON DELETE RESTRICT`); erasure requests are handled by anonymizing name/email/phone (planned, Phase 9).

## Retention (to implement in Phase 8/10 jobs)

QR tokens: delete 7 days after expiry · notifications: 180 days · sessions: Better Auth expiry · bookings, visits, payments, ledger, audit: kept.
