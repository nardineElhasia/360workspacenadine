# Day 09 — Booking mutation, concurrency and migration safety

**Project:** 360 Space coworking management system (Tanmia 360, Benghazi)
**Date:** 2026-12-08 · **Branch:** `main` · Every result below comes from real runs against PostgreSQL 18 and Chrome. No mocks were used.

## 1. Booking mutation: interface → API → PostgreSQL

| Layer | What happens | Where |
|---|---|---|
| Interface | The member picks a space type, a date and a slot (or a day), reviews the overtime terms, then confirms. A TanStack Query mutation (`useApiMutation`) sends `POST /api/v1/bookings` and refreshes the booking, attendance and subscription caches on success. | `apps/web/src/app/(app)/bookings/new-booking.tsx` |
| Client validation (Zod) | `bookingDateSchema(today, last)` accepts only a real date inside the booking window. `bookingRequestSchema` checks the request body has the shape the server expects (a daily booking, or a slot with `endsAt > startsAt` and uuid ids) before anything is sent. | same file |
| Field errors | Date in the past → "You cannot book a date that has passed." Beyond the window → "The latest date you can book is …". The input gets `aria-invalid`, the message is linked with `aria-describedby` and `role="alert"`, and **no availability request is sent**. Server refusals (409/400) appear **inside the confirm dialog** (`data-testid="booking-error"`) in the interface language, as well as in a toast. | `components/app/ui.tsx` (`Field`/`TextInput` `error`) |
| API (Zod again) | The request body is parsed with Zod in the route. The business rules live in the service: opening hours, slot boundary, advance window, plan limits, credit. | `apps/server/src/modules/bookings/` |
| Database | `bookings_capacity_guard` locks the space row and compares peak concurrency with capacity (`23P01` → HTTP 409 `BOOKING_CAPACITY`). The exclusion constraint `bookings_no_user_overlap` blocks a second booking of the same type in an overlapping period (→ 409 `BOOKING_OVERLAP`). The credit debit happens in the same transaction. | `packages/db` migrations |

**Browser proof** (`apps/server/test/e2e/journeys.e2e.ts`, Chrome + `workspace360_e2e_test`):
- *"member with a paid subscription books a desk for tomorrow"*: clicked in the UI, the row is `confirmed` in PostgreSQL, with no page errors.
- *"booking form shows Zod field errors and the server's 409 in place"*:
  - past and too-far dates show field errors, and no `/spaces/availability` request is made for them;
  - a second desk on the same day returns **HTTP 409**, shown in the dialog ("…overlaps this time");
  - still exactly one booking row.

## 2. Ten concurrent requests for the last place

Test: `apps/server/test/bookings.test.ts`, *"gives the last place to exactly one of 10 simultaneous requests (Day 09)"*. It runs on the real API (`app.request`) against `workspace360_bookings_test`.

- **Setup:** a room with capacity 1, and 10 different approved members, each with an active subscription holding 300 meeting minutes.
- **Action:** 10 `POST /bookings` for the same hour, sent together with `Promise.all`.

| Check | Result |
|---|---|
| HTTP 201 | **1** |
| HTTP 409 | **9**, all with code `BOOKING_CAPACITY` |
| Booking rows for the space | **1** (capacity never exceeded) |
| Credit: winner / others | 240 minutes (one 60-minute debit) / 300 minutes (untouched) ×9 |
| `credit_ledger` rows with reason `usage` across the 10 subscriptions | **1** (no double debit) |

Related concurrency tests that also passed in this run:
- `packages/db/test/hardening.test.ts`: 10 concurrent requests for 3 seats give exactly 3 bookings, plus cancel-versus-book races and concurrent reschedules;
- `bookings.test.ts`: 3 concurrent cancellations restore credit once.

## 3. A later migration adds a column and keeps existing data

Test: `packages/db/test/migration.test.ts` (`workspace360_migration_test`).

1. Apply only the first 5 migrations (the old schema).
2. Insert business data in the old shape: users, a plan with a credit, a space, a subscription, a payment, a booking, ledger rows, a visit and a QR token.
3. Record the columns that exist (`information_schema.columns`).
4. Apply **all** migrations, up to `20261208093518_libyan_phone`.

Checks (all passed):
- every migration is recorded (`drizzle.__drizzle_migrations`);
- `plan_credits.rollover` **did not exist before** and exists after. The old row keeps `amount = 300` and the new `NOT NULL` column takes its default `'none'`;
- the old booking keeps its `starts_at`;
- users 2, subscriptions 1, payments 1, bookings 1, visits 1, and the credit balance stays 240;
- the new constraints, triggers and indexes exist;
- only the unbound legacy QR credentials are invalidated (an intended security step).

Migrations are versioned SQL. An applied migration is never edited; `db:push` is never used.

## 4. Run it

```bash
export PATH="/Applications/Postgres.app/Contents/Versions/latest/bin:$PATH"
npm test                       # DB (64) + API (166) suites, incl. concurrency and migration
npm run test:e2e -w server     # Chrome E2E (24); ports 3000/3001 must be free
```

## 5. Results of the final run (2026-12-08)

| Gate | Result |
|---|---|
| Lint (Ultracite/Biome) | 242 files, 0 issues |
| TypeScript | 5/5 packages |
| Database tests | 64/64 |
| API tests | 166/166 |
| E2E (Chrome) | 24/24 |
| Production build | OK |
| `npm audit` | 0 vulnerabilities |
