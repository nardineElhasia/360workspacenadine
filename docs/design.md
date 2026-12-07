# 360 Space — System Design (living document)

Last update: 2026-12-07 · Status: Phases 1–6, the Phase 6 closure and the Phase 7 functional interface are implemented and tested; the visual identity and final design are deferred.

This is the current design. The Day 08 course submission is kept unchanged at [day-08/architecture-studio/nardineElhasia/design.md](day-08/architecture-studio/nardineElhasia/design.md). Details live in [PRD.md](PRD.md), [ARCHITECTURE.md](ARCHITECTURE.md), [DATABASE.md](DATABASE.md), [API.md](API.md), [SECURITY.md](SECURITY.md), [DECISIONS.md](DECISIONS.md) and [TESTING.md](TESTING.md). All diagrams are in [diagrams/index.html](diagrams/index.html), which works offline.

## 1. Problem and scope

360 Space (Tanmia 360, Benghazi) needs a real coworking management system. It covers:

- registration with admin approval;
- subscription plans and credits;
- bookings of desks and rooms;
- QR and manual attendance;
- reception work for walk-in guests;
- overtime billing, receivables and reports.

Arabic and English, light and dark themes. Money is held in integer dirhams (1 LYD = 1000 dirhams), and every timestamp is `timestamptz` on server time.

## 2. Architecture

The system is a modular monolith in a Turborepo with npm workspaces.

| Part | Technology | Role |
|---|---|---|
| `apps/web` | Next.js 16 (App Router), React 19, Tailwind, shadcn (Base UI), TanStack Form | Screens for the three roles (member, reception, admin) with a typed API client, Arabic/English (RTL/LTR) and light/dark themes. The look is temporary and neutral until the identity is approved. |
| `apps/server` | Hono 4 on Node | REST API `/api/v1/*`, structured as routes → services → DB, plus an in-process job worker |
| `packages/auth` | Better Auth 1.7 (Drizzle adapter, admin plugin) | Sessions, roles (admin, receptionist, subscriber), approval gate, Zod sign-up gate |
| `packages/db` | PostgreSQL 18, Drizzle ORM 1.0-rc | Schema, versioned migrations, seed, ERD generator, DB integrity tests |
| `packages/ui` · `packages/config` | — | Shared components and TypeScript config |

Request path: browser → Next.js → `fetch` with the session cookie → Hono middleware → route → service → PostgreSQL.

Hono middleware covers CORS, security headers, rate limit, the session, the approval gate, permissions and Zod. Each route validates its body with a strict Zod schema. Services hold the business rules inside transactions. PostgreSQL enforces the critical invariants again with triggers, check constraints, exclusion constraints and unique indexes, so the UI is never trusted.

Jobs run on a database queue (`jobs` table) with leases and `FOR UPDATE SKIP LOCKED`. Effects are idempotent through dedupe and idempotency keys, which makes restarts and multiple workers safe.

Jobs today:
- subscription expiry and renewal;
- credit cycles;
- booking reminders and no-shows;
- overtime notice, start and watch;
- closing-time review of open visits;
- QR cleanup;
- guest privacy.

## 3. Implemented features

| Area | What works (server, tested on PostgreSQL) |
|---|---|
| Registration | Self sign-up (name, email, phone, password). The account stays `pending` until an admin approves or rejects it, with a notification and an audit entry. Admins create staff accounts. |
| Plans and subscriptions | The admin manages plans and credits. Subscriptions keep a snapshot of the terms at purchase. Supported: payments, refunds, renewals, rollover, a credit ledger that never goes negative, and self-service views. |
| Spaces and bookings | Space types (daily or slot), availability, member and reception bookings, guests, a cancellation deadline with bounded credit restoration, and atomic reschedule. Capacity is enforced by DB triggers. |
| Attendance | QR codes signed by an admin-approved phone key (single-use, 30 s), manual entry and exit at reception, and occupancy by zone. A simulator stands in for real doors, and no real hardware has been tested. |
| Overtime billing | Tariffs by plan and space type with a priority order, frozen into the booking. Billed per unit on server time. A cap (minutes and/or amount) is mandatory. Reaching the cap sends the charge to review and alerts reception; the person is never given a fake exit. |
| Charges | Immutable amounts with append-only adjustments: discounts limited by a per-receptionist ceiling, waivers and corrections. Payments and refunds are kept within the balance. Review charges need approval. |
| Guests | Guest records without accounts. Day pass and room fees come from admin tariffs, with history and a price snapshot. Reception sees price and availability before confirming. |
| Unpaid charges | Admin policy: grace period, amount threshold, and one of allow / warn / block bookings / block entry / block both. Per-subscriber exemptions are possible. **Exit is never blocked.** |
| Corrections and offline | Audited attendance corrections with separate permissions. The reception offline queue syncs idempotently, and conflicts go to review. |
| Privacy | Inactive guests are anonymized. It runs as a dry run by default and is irreversible. Guests with debts or disputes are kept until settled. |

## 4. Data model — 34 tables

Every table is generated into the physical ERDs from the live PostgreSQL database (`npm run db:erd`).

| Domain | Tables |
|---|---|
| Authentication | `user`, `session`, `account`, `verification` |
| Catalog | `plans`, `plan_credits`, `space_types`, `spaces` |
| Subscriptions and credits | `subscriptions`, `payments`, `credit_ledger` |
| Bookings and guests | `bookings`, `guests` |
| Locations and access | `locations`, `access_points`, `devices`, `subscriber_devices`, `qr_tokens`, `access_events`, `visits` |
| Overtime | `overtime_policies`, `overtime_sessions` |
| Charges and policy | `charges`, `charge_adjustments`, `guest_rates`, `staff_discount_limits`, `debt_exemptions` |
| Attendance | `attendance_corrections`, `offline_operations` |
| System | `notifications`, `audit_logs`, `system_settings`, `jobs`, `staff_permissions` |

There are 10 versioned migrations (never `db:push`; an applied migration is never edited). The dev database is backed up before each migration. Plans, prices, capacities, policies and settings are data, never code.

## 5. Approved decisions

**Business decisions** (PRD §3, final):

| # | Decision |
|---|---|
| D1 | Flexible schedules per space type |
| D2 | Admin-defined packages |
| D3 | QR attendance with a manual fallback |
| D4 | Minimal personal data (name, phone, email) |
| D5 | Admin-set cancellation deadlines |
| D6 | Booking limits per plan |
| D7 | Walk-in bookings at reception |
| D8 | Self-registration with approval |
| D9 | Arabic and English |
| D10 | Light and dark themes |

**Phase 6 closure decisions** (DECISIONS.md T51–T56): guest tariffs with history; mandatory overtime cap with review; per-receptionist discount ceilings; unpaid-charges policy with exemptions; closing-time review without fake exits; guest anonymization that retains debtors until settlement.

Technical decisions T1–T56 are recorded in [DECISIONS.md](DECISIONS.md).

## 6. Registration flow (end to end)

1. **Form.** [apps/web/src/components/sign-up-form.tsx](../apps/web/src/components/sign-up-form.tsx) is a TanStack Form. It validates in the browser with the shared Zod schema [packages/auth/src/sign-up-schema.ts](../packages/auth/src/sign-up-schema.ts).
2. **Form states.** `Idle` → `Loading` (button disabled, "Submitting…") → `Success` (message, then redirect). On failure it shows one of three in-form messages: `Validation Error` (field errors and server 4xx), `Server Error` (5xx or 429) or `Network Error` (no response or offline).
3. **Retry.** Values are kept, and the button reads "Try again". A ref guard plus the disabled button mean only one request is ever in flight.
4. **Server Zod gate.** The `POST /api/auth/sign-up/email` request passes through a Better Auth `before` hook that runs the same schema. Invalid input returns `400 VALIDATION_ERROR` with `fields` before any database access.
5. **Better Auth checks.** Better Auth then refuses non-input fields (`role`, `approvalStatus`) and duplicate emails (422).
6. **Database hook.** It normalizes the phone and sets `approvalStatus = pending`.
7. **Database.** The unique email and phone constraints, and the password hash in `account`, are the last line.

Because a resend with the same email gets 422, a retry can never create a second account.

## 7. Security

- Sessions use httpOnly, secure, sameSite=lax cookies.
- Role and per-receptionist financial permissions are read from the database on every request.
- Rate limits, a single CORS origin and security headers are in place.
- No secrets are in git: only `.env.schema` is tracked, and `.env` is ignored.
- Personal data is minimal.
- Audit logs are append-only and protected by a trigger.

Full list: [SECURITY.md](SECURITY.md).

## 8. Testing

| Suite | Count | Database |
|---|---|---|
| DB integrity, hardening, upgrade and Phase 6 guarantees | 62 | separate `workspace360_*_test` databases |
| API integration on real PostgreSQL (auth, subscriptions, bookings, attendance, jobs, interface endpoints) | 115 | separate test databases |
| Browser end to end: sign-up (six states, double submit, no duplicate) and role journeys (approval, booking, desk entry/exit, every screen in both languages on desktop and phone, refused pages) | 14 | `workspace360_e2e_test` |

Commands: `npm test`, plus `npm run test:e2e -w server` (needs Chrome and free ports 3000/3001). Development data is never used by tests.

## 9. Not done yet

- **Phase 7 remainder (needs the owner's approval):** visual identity, logo, final colours and fonts, motion.
- **Phase 8:** reports, the audit viewer and notification retention.
- **Phase 9:** the final audit.
- **Phase 10:** deployment, only with approval.
- **Hardware:** real doors and scanners have not been tested.
