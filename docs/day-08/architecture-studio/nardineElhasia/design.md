# 360 Space: nardineElhasia

## 0. What my PRD adds

Every feature in my Day 3 PRD that the brief does not ask for, and where it lives in this design.

> My PRD was prepared again for this exercise. My original Day 3 file was not available. Tags used below: **[A]** assumption, **[U]** not verified.

| Feature from my PRD | Where it lives (table, column, server rule, page) |
|---|---|
| Check-in by digital membership QR code | `memberships.qrToken` (random, unique, not the user ID) · page `/me/qr` · rule `POST /api/checkins` resolves the token |
| Admin can rotate a leaked QR code | `POST /api/admin/memberships/:id/rotate-qr` writes a new `qrToken`; the old code stops working at once |
| Membership status | `memberships.status` (active, suspended, expired) + `validUntil` · checked on every booking and check-in |
| Subscriber cancels own booking | `bookings.status = 'cancelled'`, `cancelledAt`, `cancelledBy` · rule: own booking, still active, date not passed, not checked in |
| Preserve history when a space is removed | `spaces.isActive = false`, never deleted · `bookings.spaceId` FK `ON DELETE RESTRICT` |
| Admin booking management | page `/admin/bookings` · `GET/PATCH /api/admin/bookings` (admin can cancel any booking) |
| Attendance history, occupancy, filters by date and space | page `/admin/reports` · `GET /api/admin/reports?from&to&spaceId` (SQL aggregates over `bookings` + `check_ins`) |
| CSV export | `GET /api/admin/reports.csv` · admin role only · `text/csv` with a UTF-8 BOM so Excel shows Arabic correctly |
| Manual check-in when the QR fails | `check_ins.method = 'manual'` · receptionist searches by name or phone on `/reception` |
| Arabic and English, RTL and LTR | locale routes `/ar/*` and `/en/*` · `user.locale` column · `dir` set on `<html>` |
| WCAG 2.2 AA, automated tests | build rules, not runtime parts: shadcn/Base UI accessible primitives · Vitest for server rules · Playwright for booking and check-in flows |
| No online payment | not built: membership is recorded by the admin (`memberships.validUntil`) |

**Open questions my PRD leaves open** (listed in PRD §10). The design uses the assumption in brackets until the client answers:
booking unit [whole day for every kind of space, including meeting rooms] · plans [not modelled beyond `memberships.status`] · ID number [not stored] · cancellation window [until the booking date starts, Benghazi time] · per-subscriber limit [one active booking per space per day] · walk-ins [not allowed: book first, even at the desk].

**Why QR check-in fits:** the subscriber already carries a phone, because that is how they book. The QR code needs no new hardware: reception scans it with the laptop webcam or a phone camera in the browser. The `check_ins.bookingId` unique rule makes a second scan of the same booking harmless, and manual search covers a dead phone.

## 1. Diagram

```mermaid
flowchart TB
    subgraph PEOPLE["Users: a browser only, nothing to install"]
        direction LR
        SUB["<b>Subscriber</b> · own phone<br/>book · cancel · my bookings<br/>shows membership QR"]
        REC["<b>Receptionist</b> ×2 · front desk<br/>scans QR with camera<br/>manual search fallback"]
        ADM["<b>Admin</b> · the manager<br/>spaces · subscribers · memberships<br/>reports + CSV"]
    end

    subgraph DO["DigitalOcean Basic Droplet · 2 GiB / 1 vCPU · Frankfurt (FRA1) · Docker Compose"]
        direction TB
        PROXY["<b>Caddy</b><br/>automatic HTTPS<br/>/api/* → server · everything else → web"]
        subgraph WEB["apps/web · Next.js App Router"]
            direction LR
            UI["<b>Pages</b> /ar · /en<br/>/login · /me · /spaces?date · /book<br/>/me/bookings · /me/qr<br/>/reception · /reception/scan<br/>/admin · /admin/subscribers · /admin/spaces<br/>/admin/bookings · /admin/attendance · /admin/reports<br/>shadcn/ui · TanStack Query"]
            SCAN["<b>QR scanner</b><br/>browser camera, client-side<br/>sends only the token"]
        end
        subgraph SRV["apps/server · Hono on Node"]
            direction LR
            AUTHN["<b>Better Auth</b><br/>phone + password<br/>roles: admin · reception · subscriber<br/>no public sign-up"]
            ROUTES["<b>REST + Zod</b><br/>POST /api/bookings<br/>DELETE /api/bookings/:id<br/>POST /api/checkins<br/>/api/admin/* · reports.csv"]
            GUARD["<b>Role guard</b><br/>every route checks the session role<br/>before any query"]
        end
        DB[("<b>PostgreSQL</b> · Drizzle ORM<br/>Docker volume")]
        DUMP["<b>cron</b> nightly pg_dump<br/>kept 7 days on the volume"]
    end

    SNAP["<b>DigitalOcean daily backups</b><br/>whole-Droplet image, 7 days kept"]

    PEOPLE -->|"HTTPS · 360space.com.ly"| PROXY
    PROXY --> UI
    PROXY --> ROUTES
    UI -->|"fetch, same origin, session cookie"| ROUTES
    SCAN -->|"token"| ROUTES
    ROUTES --> GUARD --> AUTHN
    ROUTES -->|"booking: one transaction<br/>advisory lock on (space, date)<br/>count vs capacity · full → 409"| DB
    ROUTES -->|"check-in: token → member → today's booking<br/>unique bookingId → 409 if repeated"| DB
    AUTHN --> DB
    DUMP --> DB
    DO -.->|"every day"| SNAP
```

## 2. Stack

| Part | Runs on | Why |
|---|---|---|
| Next.js (App Router) + Tailwind + shadcn/ui | Droplet, Docker container | Already scaffolded. Mobile-first UI with accessible primitives, and supports RTL with `dir` and logical CSS properties |
| TanStack Query | Subscriber and reception browsers | Refreshes availability and today's list after each booking or check-in. **Not installed yet**: added when features start |
| Hono + Zod | Droplet, Docker container (Node) | Already scaffolded. A small REST API with one Zod schema per request, so the server rejects bad input whatever the UI sends |
| Better Auth | Inside the Hono server | Already scaffolded. Phone and password with no SMS cost. Its admin plugin gives roles, bans and admin-created accounts |
| PostgreSQL + Drizzle ORM | Droplet, Docker container + volume | Transactions and advisory locks for the capacity rule, unique constraints for check-in, and typed queries |
| Caddy | Droplet, Docker container | Free automatic HTTPS. One origin for web and API, so the auth cookie works without CORS |
| Browser QR scanner library (exact one picked by testing on the reception device) | Reception browser | No extra hardware: uses the laptop webcam or a phone camera |
| DigitalOcean Basic Droplet, FRA1 | DigitalOcean | Priced in USD on a public page, with daily backups as a one-click add-on. Frankfurt chosen as a nearby EU region **[A]**: latency from Benghazi not measured **[U]** |
| Turborepo + npm workspaces | Developer machines and CI | Already scaffolded. One repository for web, server, db, auth and ui |

## 3. Data

```mermaid
erDiagram
    user ||--o{ session : "has"
    user ||--o{ account : "credential in"
    user ||--o| memberships : "holds"
    user ||--o{ bookings : "makes"
    spaces ||--o{ bookings : "booked as"
    bookings ||--o| check_ins : "checked in once"
    user ||--o{ check_ins : "receptionist recorded"

    user {
        text id PK
        text name
        text phoneNumber UK "Better Auth phoneNumber plugin"
        text role "admin, reception, subscriber"
        boolean banned "admin plugin"
        text locale "ar or en"
        timestamp createdAt
    }
    session {
        text id PK
        text userId FK
        text token UK
        timestamp expiresAt
    }
    account {
        text id PK
        text userId FK
        text providerId "credential"
        text password "hash only"
    }
    memberships {
        uuid id PK
        text userId FK,UK "one per subscriber"
        text qrToken UK "random 128-bit, rotatable"
        text status "active, suspended, expired"
        date validUntil
        text updatedBy FK "admin"
        timestamp updatedAt
    }
    spaces {
        uuid id PK
        text nameAr
        text nameEn
        text kind "seat, desk, meeting_room"
        integer capacity "CHECK > 0, set by admin"
        boolean isActive "deactivate, never delete"
        timestamp createdAt
    }
    bookings {
        uuid id PK
        uuid spaceId FK "ON DELETE RESTRICT"
        text userId FK
        date bookingDate "Africa/Tripoli calendar day"
        text status "active, cancelled"
        timestamp createdAt
        timestamp cancelledAt
        text cancelledBy FK
    }
    check_ins {
        uuid id PK
        uuid bookingId FK,UK "one check-in per booking"
        text receptionistId FK
        text method "qr, manual"
        timestamp checkedInAt
    }
```

| Table | Who writes it | The rule it holds |
|---|---|---|
| `user`, `session`, `account` | Better Auth. Only the admin creates users | No public sign-up. `role` decides every route. A banned user cannot log in |
| `memberships` | Admin | One row per subscriber (`userId` unique). Booking and check-in need `status = 'active'` and `validUntil >= today`. `qrToken` is unique and random, so the QR shows no personal data |
| `spaces` | Admin | `capacity > 0` (CHECK). The number of spaces, their kinds and capacities are rows, never code. Removal sets `isActive = false`, and the FK RESTRICT keeps old bookings |
| `bookings` | Subscriber (create, cancel own) · Admin (cancel any) | **Capacity:** in one transaction, `pg_advisory_xact_lock(hash(spaceId, bookingDate))`, then count active bookings for that space and date, then insert only if count < capacity, otherwise 409. **Duplicate:** partial unique index `(userId, spaceId, bookingDate) WHERE status = 'active'`. **Date:** today or later, Benghazi time. **Space:** must be active |
| `check_ins` | Receptionist | `bookingId` unique: a second scan gives 409 "already checked in". The booking must be active, dated today and owned by the QR's member. `method` records `qr` or `manual` |

Busy-day load: about 60 bookings a day means about 60 locked transactions a day. The advisory lock is per space and date, so bookings for different spaces never wait on each other.

## 4. Cost

| Item | Quantity | Build (LYD) | Per month (LYD) | Price source |
|---|---|---|---|---|
| DigitalOcean Basic Droplet, Regular, 2 GiB / 1 vCPU / 50 GiB SSD / 2,000 GiB transfer, $12/mo | 1 | 135.60 (one month for staging and user testing before launch **[A]**) | 135.60 | https://www.digitalocean.com/pricing/droplets |
| DigitalOcean daily backups, 30% of Droplet cost ($3.60/mo) | 1 | 40.68 (same month) | 40.68 | https://docs.digitalocean.com/products/backups/details/pricing/ |
| Domain `360space.com.ly`, 15 LYD a year (availability **[U]**) | 1 year | 15.00 | 1.25 | Brief, fixed numbers (local registrar) |
| Caddy, PostgreSQL, Next.js, Hono, Better Auth, Drizzle, QR libraries | n/a | 0 | 0 | Open source |
| SMS, email, payment gateway | none | 0 | 0 | Not used: admin creates accounts, payment is offline |
| **Total** | | **191.28** | **177.53** | |

Budgets: 5,000 LYD to build, 200 LYD a month. 1 USD = 11.3 LYD.
Both totals are inside the budgets: build uses 3.8%, monthly uses 88.8%, with 22.47 LYD of headroom.
Rejected: the 2 GiB / 2 vCPU Droplet at $18 a month is 203.40 LYD, over the monthly budget before backups.
Prices read from the pages above on 2026-12-06. Taxes and VAT are not included **[U]**.

**Development labour (outside the 5,000 LYD build budget).** The brief says the build budget "covers setup and services only; development is quoted separately". This is an effort estimate **[A]**, not a price. No hourly rate was given, so labour cost = hours × rate, and the rate goes in the separate quote.

| Work package | Hours **[A]** |
|---|---|
| Auth, roles, admin-created accounts | 16 |
| Spaces, subscribers, memberships (admin pages and API) | 20 |
| Booking with capacity lock, cancellation, availability | 24 |
| QR membership, scan check-in, manual search fallback | 20 |
| Attendance, reports, filters, CSV export | 16 |
| Arabic/English, RTL/LTR, accessibility pass | 16 |
| Automated tests (Vitest, Playwright) | 24 |
| Server setup, HTTPS, backups, deploy | 12 |
| User testing and fixes | 16 |
| **Total** | **164** |

## 5. When it fails

The one failure I planned for, and what the user sees:

**Two subscribers try to book the last free desk at the same moment.**
Both requests reach `POST /api/bookings`. The advisory lock on that space and date lets one transaction count and insert first. The second waits, counts again, finds the space full and gets **409**.
**What the user sees:** the first gets "Booked: Desk area, Sunday 13 Dec". The second sees a message in their language, "This space is full on that date", and the availability list refreshes to show which spaces still have room that day. Nobody arrives to find someone else in their seat, which is the client's actual problem.

## 6. Not built

One thing I chose not to build or buy, and why:

**SMS or WhatsApp messages (OTP login, booking reminders).**
Both are charged per message and need a provider account and approval. The monthly headroom is only 22.47 LYD, and the brief does not ask for them. Instead, the admin creates each account with a phone number and a password, and the booking confirmation appears on screen and under "My bookings". If the client wants reminders later, they can be priced as a change.

## 7. Overruled

One thing my agent proposed that I changed, and why:

**QR-only check-in → QR plus manual subscriber search.** The QR code alone fails in ordinary situations: the reception camera does not work, the light is poor, or the subscriber's phone is dead, cracked or out of data. Reception would then fall back to the paper list this system replaces. I kept QR as the fast path and required a manual search by name or phone on `/reception`. It runs the same server rules (active membership, a booking for today, `check_ins.bookingId` unique) and is recorded as `check_ins.method = 'manual'`, so the manager can see how often the QR is not used.
