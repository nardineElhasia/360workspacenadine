# Database

PostgreSQL 18 (local: Postgres.app) · Drizzle ORM 1.0-rc · migrations in `packages/db/src/migrations` (versioned, never `db:push`).

| Database | Use |
|---|---|
| `workspace360_dev` | Development (`DATABASE_URL` in `apps/server/.env`) |
| `workspace360_test` | Automated tests; reset by the test suite on every run |

Commands: `npm run db:generate -- --name=<change>` · `npm run db:migrate` · `npm run db:seed` (idempotent) · `npm test`.

## Conventions

- `timestamptz` everywhere; business timezone is the `timezone` setting (`Africa/Tripoli`).
- Money is integer **dirhams** (1 LYD = 1000 dirhams): no floating point.
- Bilingual labels: `name_ar` / `name_en`. Notification text is rendered from `type` + `data`.
- History is preserved: foreign keys to users, spaces, plans and subscriptions are `RESTRICT`; deactivate instead of delete. Sessions, accounts, QR tokens and notifications cascade with their user.
- `credit_ledger` and `audit_logs` are append-only (triggers reject UPDATE/DELETE).

## ERD

```mermaid
erDiagram
    user ||--o{ session : has
    user ||--o{ account : has
    user ||--o{ subscriptions : holds
    plans ||--o{ plan_credits : grants
    plans ||--o{ subscriptions : "sold as"
    subscriptions ||--o{ payments : "paid by"
    subscriptions ||--o{ credit_ledger : "credits"
    space_types ||--o{ spaces : types
    spaces ||--o{ bookings : "booked in"
    user ||--o{ bookings : makes
    subscriptions |o--o{ bookings : "used for"
    bookings |o--o{ credit_ledger : "consumes"
    bookings |o--o{ visits : "attended by"
    user ||--o{ visits : "enters/exits"
    devices |o--o{ visits : "scanned at"
    user ||--o{ qr_tokens : "issued"
    devices |o--o{ qr_tokens : "redeemed by"
    user ||--o{ notifications : receives
    user |o--o{ audit_logs : "acted"

    user {
        text id PK
        text name
        text email UK
        text phone UK
        text role "admin|receptionist|subscriber"
        text approval_status "pending|approved|rejected"
        text locale "ar|en"
        boolean banned
    }
    plans {
        uuid id PK
        text code UK
        integer price_dirham
        billing_unit billing_unit
        integer duration_days
        integer internet_mbps
        integer max_active_bookings
        integer max_advance_days
        boolean is_active
    }
    plan_credits {
        uuid plan_id PK,FK
        credit_type credit_type PK
        integer amount
        credit_renewal renewal
    }
    subscriptions {
        uuid id PK
        text user_id FK
        uuid plan_id FK
        subscription_status status
        timestamptz starts_at
        timestamptz ends_at
        integer price_dirham
        jsonb plan_snapshot
    }
    payments {
        uuid id PK
        uuid subscription_id FK
        payment_kind kind
        integer amount_dirham
        payment_method method
        text received_by FK
    }
    credit_ledger {
        bigint id PK
        uuid subscription_id FK
        credit_type credit_type
        integer delta
        ledger_reason reason
        uuid booking_id FK
    }
    space_types {
        uuid id PK
        text code UK
        booking_mode booking_mode
        integer slot_minutes
        integer cancellation_deadline_minutes
        integer max_advance_days
        credit_type consumes_credit
    }
    spaces {
        uuid id PK
        text code UK
        uuid space_type_id FK
        integer capacity
        boolean is_active
    }
    bookings {
        uuid id PK
        uuid space_id FK
        text user_id FK
        uuid subscription_id FK
        timestamptz starts_at
        timestamptz ends_at
        booking_status status
        booking_source source
    }
    visits {
        uuid id PK
        text user_id FK
        uuid booking_id FK
        timestamptz checked_in_at
        timestamptz checked_out_at
        access_method check_in_method
    }
    qr_tokens {
        uuid id PK
        text user_id FK
        text token_hash UK
        timestamptz expires_at
        timestamptz redeemed_at
    }
    devices {
        uuid id PK
        device_kind kind
        text api_key_hash UK
        boolean is_active
    }
    notifications {
        uuid id PK
        text user_id FK
        notification_type type
        jsonb data
        timestamptz read_at
    }
    audit_logs {
        bigint id PK
        text actor_id FK
        text action
        text entity_type
        text entity_id
        jsonb data
    }
```

`verification` (Better Auth) and `system_settings` (key → jsonb) are standalone.

## Integrity rules enforced by the database

| Rule | Mechanism |
|---|---|
| Space capacity never exceeded | `bookings_capacity_guard` trigger locks the space row (`FOR UPDATE`) and counts overlapping active bookings → `23P01 bookings_capacity` |
| Inactive space not bookable | same trigger → `23514 bookings_space_active` |
| One person, no overlapping active bookings | exclusion constraint `bookings_no_user_overlap` (btree_gist, `tstzrange [)`) |
| Valid periods | CHECK `ends_at > starts_at` on bookings and subscriptions |
| One active subscription per user | partial unique index |
| Credit balance ≥ 0 | `credit_ledger_balance_guard` trigger locks the subscription row |
| One open visit per person | partial unique index `visits_one_open_per_user_idx` |
| QR token single use | `UPDATE … WHERE redeemed_at IS NULL AND expires_at > now() RETURNING` |
| Enumerated values | Postgres enums + CHECKs on `user.role/approval_status/locale` |

Known limit: for slot bookings with capacity > 1 the overlap count is conservative (it may refuse a booking that would fit by peak concurrency). Current seed rooms have capacity 1, where the count is exact.

## Retention (to implement in Phase 8/10 jobs)

QR tokens: delete 7 days after expiry · notifications: 180 days · sessions: Better Auth expiry · bookings, visits, payments, ledger, audit: kept.
