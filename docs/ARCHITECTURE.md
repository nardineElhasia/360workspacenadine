# Architecture

Full diagram set (C4, ERDs generated from PostgreSQL, sequences, states, data flow, deployment): [diagrams/README.md](diagrams/README.md) · viewer `diagrams/index.html` · audit: [ARCHITECTURE-AUDIT.md](ARCHITECTURE-AUDIT.md).

Modular monolith in a Turborepo: one Next.js web app, one Hono API, shared packages. Deployment target (Phase 10, not deployed): one DigitalOcean Basic Droplet with Docker Compose, Caddy, PostgreSQL and daily backups — costs in `docs/day-08/architecture-studio/nardineElhasia/design.md`.

```mermaid
flowchart TB
    subgraph Clients["Browsers (Arabic RTL / English LTR, light / dark)"]
        S["Subscriber · phone"]
        R["Receptionist · desk"]
        A["Admin"]
    end
    D["Access devices<br/>scanner · door · turnstile<br/>(simulator until hardware specs exist)"]

    subgraph Web["apps/web · Next.js App Router"]
        UI["Pages + shadcn/ui<br/>TanStack Query"]
    end

    subgraph API["apps/server · Hono (Node)"]
        MW["Middleware<br/>session · role permission · rate limit · Zod"]
        ROUTES["REST routes /api/v1/*"]
        SVC["Services (business rules)<br/>bookings · subscriptions · access · notifications"]
        AUTH["Better Auth<br/>email+password · admin plugin · roles"]
        JOBS["Scheduled jobs<br/>expiry · credit renewal · 15-min alerts · cleanup"]
    end

    subgraph Pkgs["packages"]
        DB["db: Drizzle schema, migrations, seed"]
        AU["auth: Better Auth config + permissions"]
        UIK["ui: design system components"]
    end

    PG[("PostgreSQL 18<br/>triggers · exclusion constraints")]

    Clients -->|HTTPS, same site| UI
    UI -->|fetch with session cookie| MW
    D -->|device API key| MW
    MW --> ROUTES --> SVC
    MW --> AUTH
    SVC -->|transactions| PG
    AUTH --> PG
    JOBS --> SVC
    API --- Pkgs
```

## Layers

| Layer | Rule |
|---|---|
| Route handlers | Parse (Zod), authorize, call one service, map result to HTTP. No SQL. |
| Services | All business rules; run in a DB transaction when they write. Return typed results or domain errors. |
| Database | Last line of defense: constraints and triggers for capacity, overlap, credits, single-use QR. |
| Web | Never trusted for rules; shows server results and errors. |

## Error mapping

Domain/DB error → HTTP: validation 400 · no session 401 · missing permission or unapproved account 403 · not found 404 · capacity/overlap/duplicate 409 · rate limit 429 · unexpected 500 (logged, generic body) · DB down 503.

## Access control model

Roles `admin`, `receptionist`, `subscriber` with the permission matrix in `packages/auth/src/permissions.ts` (Better Auth access control). Every route declares the permission it needs. Subscribers with `approval_status <> 'approved'` or `banned` cannot use business endpoints.

Staff permissions (`payment.read`, `payment.record`, `payment.installment`, `payment.refund`, `report.finance`, and since Phase 6 `attendance.correct_entry`, `attendance.correct_exit`, `attendance.review`, `charge.adjust`, `charge.waive`, `charge.discount`, `charge.approve`) are data, not role code: admins hold all; a receptionist holds only rows in `staff_permissions`, granted by an admin and read on every request (`lib/financial.ts`), so grants and revocations apply immediately. A payment that settles the balance needs `payment.record`, a smaller one `payment.installment` (decided inside the locked transaction). Without `payment.read`, subscription responses omit payments and amounts. DB triggers allow grants only to receptionists and only by admins, and drop all grants when a receptionist's role changes.

## Subscriber devices (implemented)

The phone creates a non-extractable WebCrypto key pair (ECDSA P-256) and registers the public key (JWK + SHA-256 thumbprint); an admin approves it. Default one active device per person. The key is software-bound: it identifies the browser profile, not hardware (clearing site data or another browser needs re-enrollment); no fingerprinting is used. Revocation is final and takes effect immediately (the DB refuses QR tokens of a non-active device).

## Entry and exit flow (implemented; tested with a simulator)

1. Approved subscriber's enrolled device signs `POST /api/v1/access/qr`; the server stores the SHA-256 of a 32-byte random token bound to device + session, TTL 30 s.
2. An access point (entry, exit or bidirectional, in a zone) posts the token with its device key (`X-Device-Key`, stored as SHA-256); direction comes from the access point, never from the token.
3. One transaction: redeem atomically, re-check eligibility on entry, open/close the visit, append an `access_events` row. Exit is never refused for membership reasons.
4. Manual fallback by reception (`method = manual`, audited). A door is "opened" only when hardware confirms (`door_confirmed_at`); simulators never confirm.
5. Building presence (`visits`) is separate from space use (`bookings.status = checked_in`, `checked_in_at`/`checked_out_at`): space check-in requires an open visit; leaving the building completes every booking in use at the exit time.

## Smart overtime billing (implemented, Phase 6)

- Tariffs: `overtime_policies` (rate per hour, unit 1/5/15/30, grace, notice, max extension, auto-charge cap, rounding, priority, optional plan and space type). Resolution: highest priority, then plan+type, plan, type, global. Switch: setting `overtime.enabled`.
- The resolved terms are frozen in `bookings.overtime_terms` at booking time (trigger: immutable); no tariff → no billing.
- Jobs (`sweep.bookings`): notice before the end, once per approved end (`dedupe_key` includes `ends_at`); `startOvertime` opens one `overtime_sessions` row per booking still in use at its original end; `watchOvertime` marks unauthorized overstays when the space is needed (vacate notice + reception alert) and closes at the cap (status `review`).
- Extension: `POST /bookings/:id/extend` moves `ends_at` through the capacity trigger (atomic; `original_ends_at` kept); time past the original end is billed at the frozen rate.
- Billing stops at exit, check-out, staff vacate, the cap, or an approved offline exit time; `closeOvertime` freezes minutes and amount and creates exactly one `charges` row (unique per session), notifies and audits. Live figures (`GET /me/attendance`, reception occupancy) are computed from server time; no per-second rows.

## Charges and payments

`charges` (overtime, day pass, room fee) hold the immutable amount; `charge_adjustments` (discount, waiver, correction) are append-only compensating entries; `payments` may target a charge. Due = amount + adjustments, paid = payments − refunds; triggers keep paid ≤ due, refunds ≤ paid, adjustments ≥ paid, and refuse payment of a review charge until `charge.approve`.

## Attendance corrections and offline queue

Corrections write `attendance_corrections` (old, new, reason, actor) in the same transaction as the change (triggers refuse any other change of a presence time). Entry and exit corrections need `attendance.correct_entry` / `attendance.correct_exit`; a financial effect is applied as a charge correction only with `charge.adjust`, otherwise it waits (`/reception/attendance/corrections/pending-financial`). The reception device queues operations offline with a client uuid; `POST /reception/offline/sync` (device key + staff session) applies clean operations at `occurred_at` and sends conflicts, clock skew (> `offline.maxClockSkewMinutes`) or age (> `offline.maxAgeHours`) to review (`attendance.review`). Re-sends return the first outcome.

## Scheduled jobs (implemented)

`apps/server/src/jobs`: a database queue (`jobs` table). The scheduler enqueues sweeps per UTC time bucket and daily jobs by Africa/Tripoli local date, deduplicated by `dedupe_key`. Workers claim with `FOR UPDATE SKIP LOCKED` and a lease; crashed jobs are reclaimed after the lease; failures retry with exponential backoff, then `dead`. Each handler is idempotent (ledger `idempotency_key`, notification `dedupe_key`, status guards), so multiple workers and restarts are safe.

## Locations

`locations` (site → floor → zone) own `spaces` and `access_points`; occupancy is counted per zone. Kept minimal: one site today, structure ready for more.
