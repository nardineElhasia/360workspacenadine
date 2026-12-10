# Testing

| Command | What |
|---|---|
| `npm run check` | Biome/Ultracite lint + format |
| `npm run check-types` | TypeScript in all packages |
| `npm test` | Vitest suites (Turborepo `test` task) |
| `npm run build` | Production build of web and server |

## Database integrity suite (`packages/db/test/integrity.test.ts`)

Runs against `workspace360_test` only (refuses any database not ending in `_test`), recreates the schema and applies all migrations each run.

| Test | Verifies |
|---|---|
| Two simultaneous requests, capacity 1 | exactly one succeeds, other `23P01 bookings_capacity` |
| 6 users race for the last seat (capacity 3) | total stays 3 |
| Cancellation frees capacity | cancelled rows are not counted |
| Back-to-back slots | half-open periods do not collide |
| Inactive space | rejected |
| Same person, overlapping bookings | `bookings_no_user_overlap` |
| Invalid period | CHECK violation |
| One active subscription per user | unique violation |
| 4 concurrent usages of 10 credits by 4 | 2 succeed, balance 2, never negative |
| Ledger append-only | UPDATE/DELETE refused |
| QR concurrent redemption | exactly one of 5 scans succeeds |
| Expired QR | refused |
| One open visit per person | unique violation |
| Role/phone constraints | invalid role and duplicate phone refused |

Audit additions: overlapping live subscriptions refused, back-to-back renewal allowed, booking with someone else's subscription refused, booking charged once and only to its own subscription, peak-concurrency capacity, visit linked only to own booking.

Per-space-type overlap: same type refused, desk + room allowed, space type copied by trigger.

Last run: 21/21 passed, 3 consecutive runs (2026-12-06).

## Hardening suite (`packages/db/test/hardening.test.ts`, `workspace360_hardening_test`)

28 tests: capacity over the whole interval (10 concurrent requests for 3 seats → 3, partial/contained overlaps, adjacency, peak occupancy, cancel-vs-book race, concurrent reschedules, capacity reduction vs booking, lifecycle); guests (one owner, day pass, no subscription, overlap, merge); subscriber devices (limit 1 under concurrent approvals, configured limit, replacement, immediate revocation, foreign/pending device, replay, expiry); locations and access events (append-only, door once, one granted event per token, immutable visits); credits (restore once and bounded even concurrently, atomic cancel+restore, no restore on expired subscription, signs, single renewal, rollover validation).

## Upgrade suite (`packages/db/test/migration.test.ts`, `workspace360_migration_test`)

Applies the first 5 migrations, inserts legacy data, applies the rest: all migrations recorded, data preserved (ledger balance 240), only unbound QR tokens removed, new constraints and triggers present. The empty-database path is covered by every other suite.

DB package total: 53/53 passed; hardening suite stable over 3 runs (2026-12-07).

## Job suite (`apps/server/test/jobs.test.ts`, `workspace360_jobs_test`)

12 tests: dedupe, no double claim by concurrent workers, lease recovery after a crash, backoff then `dead`, scheduling per bucket and Tripoli date; idempotent effects (15-minute warning once, no-show/expire once, rollover into renewal once, lapse of unused carried credit, renewal reminder once, crashed-job retry); real deadlock retried by `withTransaction`.

## API integration suite (`apps/server/test/auth.test.ts`)

Runs the real Hono app + Better Auth in-process (`app.request`) against its own database `workspace360_api_test` (so it can run in parallel with the DB suite). Covers: health, JSON 404, security headers, 429 rate limit, sign-up → pending subscriber, injected `role`/`approvalStatus` refused, phone required/validated/normalized/unique, 401 anonymous, 403 pending/banned/wrong role, receptionist can list but not approve, approve → notification + audit + 409 on repeat, reject → approve, 404 unknown user, keyset pagination + filters, validation errors (limit, cursor, unknown fields).

One-time setup: `createdb workspace360_api_test` (and `workspace360_hardening_test`, `workspace360_migration_test`, `workspace360_jobs_test`, `workspace360_subscriptions_test`, `workspace360_insights_test`, `workspace360_e2e_test`, `workspace360_day11_test`, `workspace360_assistant_test`).

Hardening additions: Better Auth endpoints (receptionist cannot create an admin or set roles, staff-created subscribers stay pending, `update-user` cannot self-approve, ban revokes the session).

## Subscription suite (`apps/server/test/subscriptions.test.ts`, `workspace360_subscriptions_test`)

18 tests: plan permissions and rollover validation, inactive plans hidden, plan edits never change existing subscriptions; eligibility (pending/staff/inactive plan refused, receptionist 403); partial and full payment, overpayment and receptionist payment refused; 5 concurrent full payments → one activation, credits granted once; free plan; overlap 409; refund bound; 3 concurrent renewals → one; suspend/resume/cancel with forfeiture, future booking cancelled, audit trail; desk usage idempotent by `requestId`; 8 concurrent usages never below zero; adjustments (note required, admin only, bounded, audited); own subscriptions/ledger only; reception reads subscriptions not payments; malformed ids 404; monthly credit cycles once; unpaid expired periods cancelled.

Financial permissions (5 tests): none by default (payments, refunds, payment list, finance report 403; detail hides money); installment vs settling payment; revocation effective on the next request; bounded refunds and finance report when granted; escalation blocked (self-grant, receptionist managing grants, grants to subscribers/admins, unknown permission, direct DB insert by non-admin, grants dropped on role change); grant/revoke audited once.

## Booking suite (`apps/server/test/bookings.test.ts`, `workspace360_bookings_test`)

12 tests: space management permissions and schedule validation; availability per slot matches bookings (28 slots, daily 1); capacity reduction refused; meeting-minute charge; schedule rules (slot boundary, opening hours, max duration, past, advance window) → `BOOKING_RULE`; pending 403, no subscription 409; 5 simultaneous requests for the last place → 1 booking, 1 charge; same-type overlap refused, desk + room allowed; plan active-booking limit; insufficient credit leaves no booking; 3 concurrent cancellations → one, credit restored once, others' bookings 404; late owner cancellation refused, staff late cancellation per policy; reschedule atomic (original kept when target full), linked, balance unchanged; guests without accounts, duplicate phone 409, search, day pass needs `payment.record`, guest overlap; reception member booking, member payment refused, scoped lists. Stable over 3 runs.

Server total: 70/70 passed (23 auth + 12 jobs + 23 subscriptions + 12 bookings, 2026-12-07). Earlier: 58/58 passed (23 auth + 12 jobs + 23 subscriptions, 3 consecutive runs of the new suite, 2026-12-07).

## Attendance and overtime suite (`apps/server/test/attendance.test.ts`, `workspace360_attendance_test`)

24 tests on real PostgreSQL. **QR/attendance:** signed single-use QR entry and exit; expired and reused tokens; 5 concurrent scans of one token → 1 granted, 4 `token_used`, one open visit; pending and revoked phones, unknown scanner key, phone clock 5 min off → refused; suspended subscription denies entry but exit is granted; manual entry/exit audited, duplicate open visit and exit without visit denied, subscriber cannot use reception; simulator cannot confirm a door. **Overtime:** tariff quoted before booking and frozen (later rate change does not affect it; DB refuses changes); leaving before or exactly at the end bills nothing; notice once per end time (extension does not duplicate); per-minute billing from the original end (25 min × 200 = 5 000 dirhams), session and charge once, notifications once; units 1/5/15, grace, rounding half-up/up/down (1 166.67 → 1 167/1 167/1 166); restart: new app instance and repeated loads give the same server-computed figures (client `Date` header ignored); next booking → unauthorized overstay flagged once, vacate notice, one reception alert, extension `BOOKING_CAPACITY`, amounts hidden without `payment.read`, staff vacate; two concurrent extensions into the last place → one 200, one 409; concurrent check-outs and exit → one receivable (DB unique); cap → review, payment refused until `charge.approve`; partial (`payment.installment`) then full (`payment.record`) payment, overpayment 409, refund needs `payment.refund`, own charges only; guest overtime billed. **Permissions:** corrections off by default, grant/revoke immediate, reason required, entry vs exit separated, financial delta pending until `charge.adjust`, applied once; direct DB edits and deletes refused; receptionist cannot grant itself `charge.adjust`; subscriber refused; audit rows. **Offline:** entry + exit applied at their real times, re-sent batch → duplicates, no second visit, reused op id with other content 409; conflict (`already_inside`), future clock, too old → review; resolve needs `attendance.review`, once; offline exit 40 min late bills only up to the approved exit (10 min = 2 000); simulator / unknown key / no session refused.

**Phase 6 closure (7 tests, same file):** guest tariff history — no tariff → 409, room fee needs a unit, a new tariff retires the old one, space tariff beats type (90 min: 3 × 5 000 = 15 000 vs 2 × 8 000 = 16 000), receptionist cannot set tariffs, DB refuses editing; tariff without a cap → 400 and DB check, unit 241 → 400, priority type < plan < plan+type, explanation and server time in the quote; minute cap (10 of 40 min) → 2 000 dirhams, review, 2 reception alerts once, visit still open, review data shows the uncapped use, admin correction to actual use (8 000); discounts — no permission 403, default ceiling 0 → `DISCOUNT_LIMIT`, receptionist cannot raise own ceiling, missing reason 400, 600 then 500 refused (cumulative), two concurrent 300 → one 201 one 409, totals 10 000 / 900 / 9 100, revoke → 403, audit; unpaid policy — warn, block_both (bookings 409 `UNPAID_CHARGES` with amount, entry `unpaid_charges`), grace not over and threshold not exceeded → no restriction, exit granted with debt, block_bookings allows entry, exemption lifts and its removal restores restrictions, receptionist cannot grant exemptions; closing review — not flagged during hours, closed date → flagged once across reruns, 1 notification and 2 alerts, no checkout written, correction needs permission and reason, departure +20 min → visit closed at that time, session and charge 4 000, audit; per-location hours flag only that branch; anonymization — dry run lists eligible and retained (`unpaid_charges`, `charge_under_review`), daily job in dry-run reports once per day and changes nothing, manual run needs `{confirm: true}` and admin, paid-off guest anonymized with charge kept, debtor and disputed guest kept, audit without phone numbers, DB refuses re-identification, debtor anonymized after settling.

## Phase 6 database suite (`packages/db/test/overtime.test.ts`, `workspace360_overtime_test`)

9 tests: payments and refunds bounded by the charge balance, charge immutable and undeletable; review charge refuses payment; adjustments signed, bounded by paid, idempotency key unique, append-only; presence time changes only with a same-transaction correction, reason required, corrections undeletable; overtime terms frozen, one session per booking, booking terms immutable; offline operation resolved once; guest tariff one active per scope, retire once, no edit or delete; overtime cap required, discount ceilings only for receptionists by admins (0–100); closing flag set once; anonymized guest check and irreversibility.

## Sign-up validation (`apps/server/test/auth.test.ts`)

3 tests: the Zod `before` hook refuses invalid name, password and phone together (`400 VALIDATION_ERROR` with `fields`) and writes nothing; malformed types, unknown locale and a 129-character password are refused; `role`/`approvalStatus` are still refused, a valid sign-up creates a pending subscriber with a normalized phone, and the same email again gives 422 without a second row.

## Browser end-to-end suite (`apps/server/test/e2e/sign-up.e2e.ts`, `workspace360_e2e_test`)

`npm run test:e2e -w server` (Chrome from `CHROME_PATH` or the macOS default; ports 3000/3001 must be free). Starts the real API in process on the separate test database and `next dev`, then drives the real sign-up form in headless Chrome. 6 tests: Idle; client validation (4 field errors, 0 requests); server validation when browser checks are bypassed; Server Error (500) with values kept and "Try again"; Network Error (dropped connection and offline, no request while offline), values kept; Loading with 5 extra clicks + Enter → exactly 1 request, redirect, one pending subscriber with a hashed password; resending the same details → "already exists", still one account.

## Interface support suite (`apps/server/test/insights.test.ts`, `workspace360_insights_test`)

11 tests: `/me/permissions` (grants empty until approved, exact receptionist grants, all 12 for admins, 401 without session); `/me/visits` own-only and 403 for pending; reception visit and access-event logs (staff only, ≤ 93-day range, reversed range 400); admin overview counters and usage per business day (admin only); audit viewer with filters (receptionist 403); member search by name/email/phone with literal wildcards; desk registration by a receptionist creates a `pending` subscriber, a role in the body is refused (403), subscribers cannot create users.

## Role journeys (`apps/server/test/e2e/journeys.e2e.ts`, `workspace360_e2e_test`)

8 browser tests on Chrome → `next dev` → API → PostgreSQL, sharing `test/e2e/harness.ts` with the sign-up suite:
- admin approves a pending registration in the users screen (DB → approved);
- member with a paid subscription books a desk for tomorrow through the booking screen (DB → one confirmed booking; same-day self-service is refused by the server and the screen now says so);
- receptionist records the member's entry and exit at the desk (DB → visit opened then closed);
- every screen of each role (member 8, receptionist 12, admin 22) in English at 1280 px and Arabic RTL at 390 px: correct `dir`, a heading, no error state, no forbidden state, no sideways scrolling, no page/console errors, no 5xx;
- member is refused reception/admin screens, receptionist is refused admin-only screens; the header switches language and direction.

Totals (2026-12-07, Phase 7): DB 62/62 (4 files), server 115/115 (6 files), browser E2E 14/14 (2 files), lint 239 files clean, types 5/5 packages, web build OK, `npm audit` 0.

## Day 10 authentication and route locking (`apps/server/test/day10-auth.test.ts`, `workspace360_day10_test`)

20 tests with real HTTP status codes and `Set-Cookie` headers: the login cookie (HttpOnly, Secure, SameSite=Lax, Path, Max-Age); `__Secure-` prefix on an HTTPS URL; scrypt hash stored; wrong password or unknown email gives 401 with no cookie and no session row; sign-out sends `Max-Age=0` and deletes the row, and the old cookie gets 401. All 81 `/admin` and `/reception` routes are enumerated from the router: no cookie gives 401, three forged cookies give 401, an approved subscriber gets 403, a receptionist without grants gets 403 on every admin-only route; no escalation through `set-role`, `create-user` or `impersonate-user`; correct role gives 200; a database grant applies and is revoked immediately; a role change applies on the next request; expired and revoked sessions give 401. JWT lab (4): an edited payload gets 401, `alg: none`, a wrong key, an expired or missing token get 401, and the lab is not reachable through the API. Evidence script: `npx tsx test/lab/day10-evidence.ts`. Details: `docs/day-10/README.md`.

## Day 10 Chrome E2E (`apps/server/test/e2e/day10.e2e.ts`, `workspace360_e2e_test`)

6 tests: wrong password (401, error shown, no cookie); cookie flags as Chrome stores them and hidden from `document.cookie`; subscriber refused staff pages, with 403 from staff APIs called from the page; receptionist refused admin-only APIs; sign-out from the account menu (cookie removed, 401, replay 401, redirect to login); session revoked by an admin gives 401 and a return to login.

Day 10 cycle 2: 3 more API tests (`X-Forwarded-For` cannot bypass the sign-in limit: forged chain, one trusted proxy, separate clients; `resolveClientIp`), and a security-header Chrome test in `day10.e2e.ts` (7 tests).

## Day 10 desk dashboard (`apps/server/test/e2e/day10-desk.e2e.ts`, `workspace360_e2e_test`)

7 tests:
- filters in the URL (`date`, `days`, `status`), restored after a refresh and from a shared link opened by another staff member;
- empty state;
- loading skeletons (response held back);
- error state after a simulated 500 (3 attempts), then Try again recovers;
- an expired session and a tampered cookie each lead to `/login`;
- cancel from the dashboard with a script-tag reason: stored exactly in PostgreSQL, still cancelled after a refresh, shown as plain text to the member, 0 script or img elements, `window.__xss` undefined, the same after a reload.

Totals (2026-12-08, cycle 2):
- DB 64/64 and server 189/189 passed.
- Browser E2E: 42 tests; the final full run had 40 passing.
- The 2 failures (`journeys`: reschedule and extend) depend on the time of day: they fail after 23:00 Tripoli time on unmodified `main` too, and pass at other hours.
- Lint 248 files, types 5/5, build OK, `npm audit` 0.

## Planned

Playwright E2E for RTL/LTR, light/dark, responsive and accessibility checks (Phase 7/9). Manual-only: real QR scanner hardware, doors and turnstiles, real phones (camera QR display), usability with staff. Not tested: real door/turnstile integration (no hardware).

## Validation rules (2026-12-08)

- `apps/server/test/validation.test.ts` (36 unit tests): Libyan mobile normalization (local, national, +218, 00218, separators, Arabic-Indic and Persian digits, bidi marks) and refusals (landlines, 090/096, short/long, foreign, letters); names (Arabic, Latin, hyphen/apostrophe/dot accepted; digits, symbols, one letter, over 120 refused; spaces collapsed); e-mail trimmed and lower-cased.
- `auth.test.ts` (+3): sign-up refuses non-Libyan numbers with a `phone` field error and stores typed local/Arabic-Indic/00218 forms canonically; names with digits or markup refused, Arabic name stored with collapsed spaces; whitespace-only password and malformed e-mail refused.
- `insights.test.ts`: reception `create-user` refuses a foreign number; member search by the local form `09…` finds the stored `+2189…`.
- `integrity.test.ts` (+1): DB checks `user_phone_libyan_mobile_check` / `guests_phone_libyan_mobile_check` refuse non-canonical numbers; a guest without phone is allowed.
- `sign-up.e2e.ts` (+1): Chrome refuses a name with digits and an Egyptian number in the form, in the interface language, with no request sent.

## Phase 7 final verification (2026-12-08)

- **Day 09** (see `docs/day-09/README.md`):
  - 10 concurrent bookings for the last place → 1×201, 9×409 `BOOKING_CAPACITY`, one booking row, one credit debit (`bookings.test.ts`);
  - migration test proves a later column (`plan_credits.rollover`) is added to tables holding data with every row kept (`migration.test.ts`, 5 tests).
- **Validation review:**
  - duplicate phone refused in every typed form after normalization (sign-up; guests via the local form);
  - names: compound Arabic, tashkeel, tatweel, Latin with accents, Vietnamese and Scandinavian names accepted; a tatweel-only name is refused (fixed: tatweel no longer counts as a letter); digits (Latin or Arabic-Indic), emoji and markup refused.
- **Chrome E2E** (`journeys.e2e.ts`, 21 tests; `sign-up.e2e.ts`, 7 tests):
  - registration approval, booking, booking-form field errors and an inline 409, reschedule and cancel;
  - reception manual entry/exit;
  - QR chain: admin creates a reception scanner (key shown once) → member registers the phone (WebCrypto key) → admin approves → phone issues signed tokens → reception scanner simulator: entry granted, occupancy shows the member, same token refused `token_used`, token presented after 30 s refused `token_expired`, exit granted;
  - offline desk: entry and exit queued while Chrome is offline, nothing written, synced automatically on reconnect, one visit only;
  - admin creates a space type, space, plan (15.5 LYD → 15 500 dirhams) and guest tariff in the UI, and the member sees the new type;
  - admin renews a subscription, collects 40 + 60 LYD installments (credits granted once), refunds 10 LYD;
  - admin revokes then grants `payment.read`, and the receptionist's screen is forbidden then open on the next load;
  - every screen in English desktop and Arabic RTL phone;
  - role refusals; language switch.
- **Phase 7 closure, Chrome with controlled test time** (`journeys.e2e.ts`, 4 tests). A checked-in booking cannot be moved back in time (DB trigger), so each booking is placed in the test database already in use at a past time, with the tariff frozen from the real quote endpoint; the overtime jobs are run directly instead of waiting for the scheduler; everything else goes through Chrome. Test tariff: 12 LYD/h, 15-minute units, automatic cap 9 LYD.
  - overtime: 20 min past the end → member's attendance card and reception occupancy both show "Running", 30 billed minutes, 6 LYD, cap 9 LYD; minutes past the end increase on the server clock without a reload (20 s polling); reception "Vacate space" → session closed (30 min, 6 000 dirhams), one charge; re-running the jobs adds nothing; member's charges show 6 LYD;
  - correction: receptionist (`attendance.correct_exit`) sets the exit to end + 10 min → one correction row, delta −3 000, charge still 6 000 (no `charge.adjust`); admin "Apply to the charge" → due 3 000, one adjustment row, a second apply → 409; member sees 3 LYD;
  - cap: 50 min past the end (uncapped 12 LYD) → session `review`/`cap` at 9 000, one charge requiring review, jobs re-run twice; member sees "In review"; receptionist sees "Cap reached" / "Still inside" with no Approve, Collect or Discount; admin approves in the UI (`approved_at` set);
  - discounts: `charge.discount` with the default 0 % ceiling → refused in the UI (`DISCOUNT_LIMIT`), nothing written; admin sets 10 % in the staff dialog; 0.6 LYD accepted, 0.4 refused (cumulative), 0.3 sent with a double click → applied once; DB: two discounts (−600, −300), due 8 100; member sees 8.1 LYD;
  - extension: booking in use in a one-person room, next booking 45 min after its end → extend 30 min accepted (`ends_at` +30, `original_ends_at` kept), another 30 min refused "No capacity is left" with `ends_at` unchanged; member's attendance shows "Originally ended at".
- **Still API-only** (PostgreSQL): credit usage at the desk and re-sent offline batches (`attendance.test.ts`, `subscriptions.test.ts`).
- **Screen audit** (dev data, 28 screens × 4 combinations: ar/phone/dark, en/tablet/light, ar/desktop/light, en/desktop/dark):
  - 112 loads with 0 console errors or warnings, 0 sideways overflow, 0 error or forbidden states, 0 unnamed buttons or links, 0 duplicate API requests;
  - 3–8 API requests per full load (3 shared: session, permissions, unread notifications);
  - heap after 3 passes through all screens: 25.3→27.6→28.0 MB (member), 25.9→27.5→28.0 (reception), 27.5→30.9→31.6 (admin), levelling off with no sign of a leak;
  - idle polling: unread notifications every 60 s; live attendance on home every 30 s; admin overview every 60 s.


## 360 Assistant (development only; see `docs/360-assistant/README.md`)

- Route suite `apps/server/test/day11-assistant.test.ts` (`workspace360_assistant_test`, fake SDK): 16 tests.
- Tools and grounding `apps/server/test/day11-assistant-tools.test.ts` (no DB, no SDK): 8 tests.
- Web unit tests `npm test -w web` (Vitest, pure conversation engine): 17 tests.
- Browser `npm run test:e2e -w server -- assistant` (scripted model through the real route; real availability, credits and booking): 6 tests.
- Live evaluations (spend tokens): `npm run eval:day11 -w server -- <label>` (10 cases) and `npm run eval:assistant -w server -- <label>` (29 multi-turn turns, booking and questions; tools on `docs/360-assistant/eval/workspace-fixture.json`).
