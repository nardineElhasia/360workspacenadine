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

Financial permissions (`payment.read`, `payment.record`, `payment.installment`, `payment.refund`, `report.finance`) are data, not role code: admins hold all; a receptionist holds only rows in `staff_permissions`, granted by an admin and read on every request (`lib/financial.ts`), so grants and revocations apply immediately. A payment that settles the balance needs `payment.record`, a smaller one `payment.installment` (decided inside the locked transaction). Without `payment.read`, subscription responses omit payments and amounts. DB triggers allow grants only to receptionists and only by admins, and drop all grants when a receptionist's role changes.

## Subscriber devices (planned API, DB implemented)

The phone creates a non-extractable WebCrypto key pair (ECDSA P-256) and registers the public key (JWK + SHA-256 thumbprint); an admin approves it. Default one active device per person. The key is software-bound: it identifies the browser profile, not hardware (clearing site data or another browser needs re-enrollment); no fingerprinting is used. Revocation is final and takes effect immediately (the DB refuses QR tokens of a non-active device).

## Entry and exit flow (planned API, DB implemented)

1. Approved subscriber's enrolled device signs `POST /api/v1/access/qr`; the server stores the SHA-256 of a 32-byte random token bound to device + session, TTL 30 s.
2. An access point (entry, exit or bidirectional, in a zone) posts the token with its device key; direction comes from the access point, never from the token.
3. One transaction: redeem atomically, re-check eligibility on entry, open/close the visit, append an `access_events` row. Exit is never refused for membership reasons.
4. Manual fallback by reception (`method = manual`, audited). A door is "opened" only when hardware confirms (`door_confirmed_at`); simulators never confirm.

## Scheduled jobs (implemented)

`apps/server/src/jobs`: a database queue (`jobs` table). The scheduler enqueues sweeps per UTC time bucket and daily jobs by Africa/Tripoli local date, deduplicated by `dedupe_key`. Workers claim with `FOR UPDATE SKIP LOCKED` and a lease; crashed jobs are reclaimed after the lease; failures retry with exponential backoff, then `dead`. Each handler is idempotent (ledger `idempotency_key`, notification `dedupe_key`, status guards), so multiple workers and restarts are safe.

## Locations

`locations` (site → floor → zone) own `spaces` and `access_points`; occupancy is counted per zone. Kept minimal: one site today, structure ready for more.
