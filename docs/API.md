# API

Base: `/api/v1` (Hono, `apps/server`). Auth: Better Auth at `/api/auth/*` (session cookie). Devices: `X-Device-Key: <key>` (shown once at creation/rotation).

Status: Phases 3–6 (and the Phase 6 closure) implemented and tested; the remaining planned endpoints are listed at the end. An OpenAPI document will be generated from the Zod schemas.

## Conventions

- JSON bodies validated with Zod; unknown fields rejected.
- Errors: `{ "error": { "code": "BOOKING_CAPACITY", "message": "…" } }` with codes 400, 401, 403, 404, 409, 429, 500, 503 (see ARCHITECTURE.md).
- Lists: `?limit=` (max 100) `&cursor=`; filters as query params; responses `{ items, nextCursor }`.
- Times in ISO 8601 with offset; money as integer dirhams.

## Implemented (Phase 3)

| Endpoint | Access | Notes |
|---|---|---|
| `GET /health` | public | `200 {status:"ok",database:"up"}` or `503 {status:"degraded"}` |
| `GET /me` | signed in (any approval state) | Own profile incl. `approvalStatus`, `role` |
| `PATCH /me` | approved | Strict body: `name`, `phone`, `locale` (`ar`/`en`) |
| `GET /admin/users` | `user:list` (admin, receptionist) | `?approval=&role=&limit=&cursor=`; newest first |
| `POST /admin/users/:id/approve` · `/reject` | `user:update` (admin) | Optional `{reason}`; allowed: pending→approved/rejected, rejected→approved; else 409. Writes notification + audit row |

Sign-up: `POST /api/auth/sign-up/email` with `{name,email,password,phone,locale?}`; phone must be a Libyan mobile (091–095; local, +218 or 00218 form, separators and Arabic-Indic digits accepted) and is stored as `+2189XXXXXXXX`; name is letters only (Arabic/Latin, spaces . - ') with ≥ 2 letters; password 10–128, not only spaces. The same rules apply to `/api/auth/admin/create-user`, `PATCH /me` and guests; `role`/`approvalStatus` in the body are refused (400).

Better Auth endpoints (`/api/auth/*`) are part of the attack surface: `admin/create-user` and `admin/set-role` require `user:set-role` (admin only); users created by staff start `pending` unless created by an admin as staff; `update-user` cannot change role or approval (tested).

Error codes in use: `VALIDATION` 400, `BAD_REQUEST` 400/413, `UNAUTHENTICATED` 401, `ACCOUNT_NOT_APPROVED` 403, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT`/`BOOKING_*` 409, `RATE_LIMITED` 429 (+`Retry-After`), `INTERNAL` 500, `SERVICE_UNAVAILABLE` 503.

## Implemented (Phase 4: plans and subscriptions)

| Endpoint | Access | Notes |
|---|---|---|
| `GET /plans` · `GET /plans/:id` | `plan:read` (all approved roles) | Active plans with credits; `?includeInactive=true` honoured only for `plan:manage` |
| `POST /admin/plans` · `PATCH /admin/plans/:id` | `plan:manage` (admin) | Strict body; `credits` replaces the set; rollover `limited` needs `rolloverMax`; edits affect future sales only (snapshot). Audited |
| `GET /admin/subscriptions` | `subscription:read` (admin, receptionist) | `?userId=&status=&limit=&cursor=` |
| `GET /admin/subscriptions/:id` · `/:id/ledger` | `subscription:read` | Detail with `balances`, `paidDirham`, `payments`; ledger `?before=<id>&limit=` |
| `POST /admin/subscriptions` | `subscription:manage` (admin) | `{userId, planId, startsAt?}`; approved, non-banned subscribers and active plans only; created `pending_payment` (free plans activate at once); overlap → 409 `SUBSCRIPTION_OVERLAP` |
| `POST /admin/subscriptions/:id/renew` | `subscription:manage` | `{planId?}`; from active/suspended; starts at the current `endsAt`; one successor (409 on repeat) |
| `POST /admin/subscriptions/:id/payments` · `/refunds` | admin, or receptionist granted `payment.record` (settles the balance) / `payment.installment` (partial) / `payment.refund` | `{amountDirham, method, reference?, note?}`; partial payments allowed, never above the price; refunds never above net received; full payment activates and grants credits once |
| `POST /admin/subscriptions/:id/suspend` · `/resume` · `/cancel` | `subscription:manage` | `{reason?}`; cancel forfeits remaining credits and cancels future confirmed bookings (with notification); suspension does not extend the period |
| `POST /admin/subscriptions/:id/adjustments` | `subscription:manage` | `{creditType, delta≠0, note}`; balance never negative (409 `INSUFFICIENT_CREDIT`) |
| `POST /admin/subscriptions/:id/usage` | `subscription:record-usage` (admin, receptionist) | `{creditType, amount, note?, requestId?}`; active and in period; same `requestId` → 200 with `replayed: true`, no second charge |
| `GET /admin/payments` | admin or `payment.read` grant | `?from=&to=&limit=&cursor=` |
| `GET /admin/reports/finance?from=&to=` | admin or `report.finance` grant | Received, refunded, net and per-method totals in `[from, to)` (max one year) |
| `GET /admin/staff/:id/permissions` · `PUT`/`DELETE /admin/staff/:id/permissions/:permission` | admin only (`user:set-role`) | Receptionists only (409 otherwise); idempotent; changes audited (`staff.permission.grant/revoke`) |
| `GET /admin/subscriptions/:id` without `payment.read` | — | `payments` and `paidDirham` omitted |
| `GET /me/subscriptions` · `/me/subscriptions/:id/ledger` | approved, own data only | Others' ids → 404 |

Malformed or unknown ids → 404. Jobs (`sweep.subscriptions`): monthly credit cycles (`subscription.creditCycleDays`, default 30) and cancellation of unpaid periods that ended.

## Implemented (Phase 5: spaces and bookings)

| Endpoint | Access | Notes |
|---|---|---|
| `GET /spaces` · `/spaces/types` · `/spaces/availability?date=YYYY-MM-DD&spaceTypeId=` | `space:read` | Availability per slot (or whole day for daily types) within opening hours (settings), using the DB peak-occupancy function |
| `POST /admin/spaces/types` · `PATCH /admin/spaces/types/:id` · `POST /admin/spaces` · `PATCH /admin/spaces/:id` | `space:manage` | Audited; booking mode immutable; capacity reduction/deactivation under future bookings → 409 |
| `GET /bookings?from=&to=` | `booking:read-own` | Own bookings (range ≤ 62 days) |
| `POST /bookings` | `booking:create-own` | `{spaceId, date}` (daily) or `{spaceId, startsAt, endsAt}` (slot); rules: opening hours, slot alignment, min/max minutes, not in the past, advance window (type and plan), active subscription covering the period, plan active-booking limit, meeting-minute charge in the same transaction |
| `POST /bookings/:id/cancel` · `/reschedule` | `booking:cancel-own` (+`create-own`) | Before the deadline only; credit restored once; reschedule = cancel + linked new booking, atomic, same space type |
| `GET /reception/bookings?from=&to=&userId=&guestId=&spaceId=&status=` | `booking:read-any` | |
| `POST /reception/bookings` | `booking:create-any` | Exactly one of `userId` / `guestId`; optional guest day-pass `payment` needs the `payment.record` grant (admins implicit); may book the current slot |
| `POST /reception/bookings/:id/cancel` · `/reschedule` | `booking:cancel-any` | Late cancellation allowed; credit restored only if `late_cancellation_restores_credit`; audited |
| `GET /reception/guests?q=` · `POST /reception/guests` | `booking:create-any` | Name + phone or email; phone normalized, one live record per phone (409) |

Errors: `BOOKING_RULE` 400, `BOOKING_CAPACITY` / `BOOKING_OVERLAP` / `BOOKING_LIMIT` / `NO_ACTIVE_SUBSCRIPTION` / `CANCELLATION_DEADLINE` / `INSUFFICIENT_CREDIT` 409. Any other DB check violation → 409 (never 500).

## Implemented (Phase 6: attendance, access control, overtime, charges)

| Endpoint | Access | Notes |
|---|---|---|
| `GET/POST /me/devices` · `POST /me/devices/:id/revoke` | approved | Enroll a P-256 public JWK (pending until approved), list, revoke own |
| `POST /access/qr` | approved + session | `{deviceId, timestamp, signature}` (ECDSA over `360qr:<deviceId>:<timestamp>`, ±60 s) → `{token, expiresAt, serverTime, ttlSeconds}` |
| `POST /access/scan` | device key | `{token, direction?}` (direction from the point; required at bidirectional points) → `{result, reason?, eventId, visitId?}`. Deny reasons: `invalid_token`, `token_used`, `token_expired`, `device_revoked`, `account_not_allowed`, `subscription_inactive`, `unpaid_charges`, `no_booking_today`, `reentry_not_allowed`, `already_inside`, `no_open_visit` |
| `POST /access/heartbeat` · `/access/events/:id/door-confirmed` | device key | Door confirmation refused for simulators (409) |
| `POST /reception/entry` · `/reception/exit` | `attendance:check-in` / `check-out` | `{userId | guestId, accessPointId?}`; audited; exit never refused for membership/money |
| `GET /spaces/:id/overtime-terms` | approved | Tariff a booking would freeze now; staff may pass `?userId=` |
| `POST /bookings/:id/check-in` · `/check-out` · `/extend {minutes}` | owner | Check-in from start − `booking.checkInEarlyMinutes`, requires an open visit; extension: in use, tariff present, slot-aligned, ≤ max extension and closing, capacity (409 `BOOKING_CAPACITY`) |
| `POST /reception/bookings/:id/check-in` · `/check-out` · `/vacate` · `/extend` | `attendance:*` / `booking:create-any` | Vacate closes overtime with reason `staff` and notifies |
| `GET /me/attendance` | approved | Live counter: `visit`, `bookings[] {startsAt, endsAt, originalEndsAt, secondsLeft, overtimeTerms, overtime {status, scheduledEndAt, billingStartsAt, elapsedMinutes, billableMinutes, estimatedAmountDirham, rateDirhamPerHour, unitMinutes, autoChargeCapDirham, unauthorizedSince}}`, `serverTime`, `timeZone` |
| `GET /me/charges` · `/me/charges/:id` | approved | Own receivables: `amountDirham`, `dueDirham`, `paidDirham`, adjustments, payments |
| `GET /me/notifications?unread=&before=` · `POST /me/notifications/:id/read` | approved | Fetch marks `delivered_at` |
| `GET /reception/occupancy` | `attendance:read` | People inside, per-space and per-location (zone/floor/site) rollup, running overtime (amounts only with `payment.read`) |
| `POST /reception/attendance/corrections` | `attendance.correct_entry` / `correct_exit` | `{target: visit|booking, targetId, field, value, reason}` → `{correction, financialPending}` |
| `GET /reception/attendance/corrections?bookingId=&visitId=` | `attendance:read` | History (old/new/reason/actor) |
| `GET /reception/attendance/corrections/pending-financial` · `POST …/:id/apply-financial` | `charge.adjust` | Applies the overtime delta as a charge correction once |
| `POST /reception/offline/sync` | device key (reception scanner) + `attendance:check-in`,`check-out` | `{operations: [{id, kind, userId|guestId, occurredAt}]}` (≤ 100) → per op `{status: applied|review, reviewReason, duplicate}` + `serverTime` |
| `GET /reception/offline?status=` · `POST /reception/offline/:id/resolve {action: apply|reject, resolution}` | `attendance.review` | Once only |
| `GET /admin/charges?state=open|settled|review&userId=&guestId=` · `/:id` | `payment.read` | |
| `POST /admin/charges/:id/payments` · `/refunds` | `payment.record` (settles) / `payment.installment` (partial) / `payment.refund` | `{amountDirham, method, reference?, note?}`; notifies `payment_received` |
| `POST /admin/charges/:id/adjustments` | discount `charge.discount`, waiver `charge.waive`, correction `charge.adjust` | `{kind, amountDirham, reason, idempotencyKey?}` |
| `POST /admin/charges/:id/approve` | `charge.approve` | Review charges only |
| `GET/POST /admin/overtime/policies` · `PATCH /admin/overtime/policies/:id` | `settings:manage` | Tariffs |
| `GET /admin/overtime/report?from=&to=` | `report.finance` | Sessions, minutes, billed, due, paid, in review, unauthorized |
| `GET/PATCH /admin/settings` | `settings:manage` | Whitelisted keys (guests.policy, overtime.enabled, charges.*, offline.*, booking.*, qr.ttlSeconds, access.maxSubscriberDevices); audited |
| `/admin/devices/subscriber-devices[/:id/approve|revoke]` · `/access-devices[/:id, /:id/rotate-key, /:id/revoke]` · `/locations` · `/access-points` | `device:manage` | Phone approval/replacement (`replacesId`), scanners/doors/turnstiles/simulators, keys, zones |

Guest bookings (`POST /reception/bookings` with `guestId`) create a charge at the active guest tariff (409 `CONFLICT` when none) with optional `discountDirham` (+ `discountReason`, required) and `payment`.

## Implemented (Phase 6 closure)

| Endpoint | Access | Request → response · errors |
|---|---|---|
| `GET /admin/guest-rates?includeRetired=` | `settings:manage` | → `{items: [{id, kind, priceDirham, unitMinutes, spaceId, spaceTypeId, createdAt, createdBy, retiredAt}]}` |
| `POST /admin/guest-rates` | `settings:manage` | `{kind: day_pass|room_fee, priceDirham, unitMinutes (room_fee only, 1–1440), spaceId? | spaceTypeId?}` → 201 tariff; the previous active tariff of the same scope is retired atomically; audited · 400 validation |
| `POST /admin/guest-rates/:id/retire` | `settings:manage` | → tariff · 404, 409 already retired |
| `GET /reception/guest-quote?spaceId=&date= | &startsAt=&endsAt=` | `booking:create-any` | → `{startsAt, endsAt, minutes, priceDirham, rateId, unitMinutes, unitPriceDirham, available}` · 400 (slot space without period), 404, 409 no tariff |
| `GET /spaces/:id/overtime-terms` | approved | → `{terms, explanation {billed, unitMinutes, pricePerUnitDirham, rateDirhamPerHour, rounding, freeMinutesAfterEnd, capMinutes, capDirham, clock: "server", startedUnitCounts}, serverTime}` |
| `POST /admin/overtime/policies` | `settings:manage` | adds `autoChargeCapMinutes`; at least one cap required (400), `unitMinutes` 1–240 |
| `GET /admin/charges/:id` | `payment.read` | adds `discountDirham`, `overtimeReview {billedMinutes, actualBillableMinutes, actualEnd, capped, stillInside, uncappedAmountDirham}` for overtime charges |
| `POST /admin/charges/:id/adjustments` (discount) | `charge.discount` + ceiling | 409 `DISCOUNT_LIMIT` when the cumulative discount would exceed the staff ceiling; 400 without reason |
| `GET/PUT /admin/staff/:id/discount-limit` | `user:set-role` | `{maxPercent 0–100}` → `{userId, maxPercent}`; audited · 409 (grantee not a receptionist) |
| `GET /me/charges` | approved | → `{items, standing {outstandingDirham, overdueDirham, exempt, exemptUntil, warning, restrictions {bookings, entry, exit: false}, policy}}` |
| `GET /admin/users/:id/standing` | `subscription:read` | same `standing` object |
| `GET /admin/debt-exemptions` · `PUT/DELETE /admin/debt-exemptions/:userId` | `subscription:manage` | PUT `{reason, expiresAt?}`; audited · 404 on delete when none |
| `POST /bookings` · `/reception/bookings` (member) | as before | 409 `UNPAID_CHARGES` `{details: {outstandingDirham, overdueDirham}}` under `block_bookings`/`block_both` |
| `POST /reception/entry` · `/access/scan` | as before | denial reason `unpaid_charges` under `block_entry`/`block_both`; exit never refused |
| `GET /reception/open-visits?flagged=true` | `attendance:read` | → `{items: visits}` (open; flagged at closing) |
| `POST /reception/attendance/corrections` | `attendance.correct_exit` | on an open visit's `checked_out_at`: records the exit at the approved time and recomputes overtime |
| `GET /admin/privacy/guests` | `settings:manage` | dry run → `{dryRun: true, anonymized: 0, plan {cutoff, eligible[], retained[{guestId, reasons, outstandingDirham}]}}` |
| `POST /admin/privacy/guests/anonymize` | `settings:manage` | `{confirm: true}` (400 otherwise) → `{dryRun: false, anonymized, plan}`; irreversible; audited with ids only |
| `PATCH /admin/settings` | `settings:manage` | new keys: `charges.unpaidPolicy {graceDays, thresholdDirham, mode}`, `closedDates [YYYY-MM-DD]`, `openingHours`, `openingHours.byLocation {locationId: {start, end}}`, `retention.guestInactiveMonths`, `retention.guestAnonymization off|dry_run|apply`; removed `charges.blockEntryWhenUnpaid`, `charges.maxStaffDiscountPercent`, guest prices |

Error codes (all `{error: {code, message, details?}}`): `VALIDATION`, `BAD_REQUEST` 400 · `UNAUTHENTICATED` 401 · `FORBIDDEN`, `ACCOUNT_NOT_APPROVED` 403 · `NOT_FOUND` 404 · `CONFLICT`, `BOOKING_OVERLAP`, `BOOKING_CAPACITY`, `BOOKING_LIMIT`, `BOOKING_RULE`, `CANCELLATION_DEADLINE`, `INSUFFICIENT_CREDIT`, `NO_ACTIVE_SUBSCRIPTION`, `SUBSCRIPTION_OVERLAP`, `DISCOUNT_LIMIT`, `UNPAID_CHARGES` 409 (some rule codes may use 400/403 — see `lib/errors.ts`) · `RATE_LIMITED` 429 · `INTERNAL` 500 · `SERVICE_UNAVAILABLE` 503.

## Implemented (Phase 7: interface support)

| Endpoint | Access | Notes |
|---|---|---|
| `GET /me/permissions` | signed in | `{role, approvalStatus, banned, staffPermissions[], timeZone, openMinutes, closeMinutes}`; grants empty until approved |
| `GET /me/visits?limit=` | approved | Own visits, newest first (location names, methods, review flag) |
| `GET /reception/visits?from=&to=&userId=&guestId=&limit=` | `attendance:read` | Visits with person name; range ≤ 93 days |
| `GET /reception/access-events?from=&to=&userId=&guestId=&limit=` | `attendance:read` | Granted and denied events with deny reason |
| `GET /admin/insights/overview` | `report:read` (admin) | Pending approvals, subscriptions by status, people inside, bookings today (business day), open charges and outstanding dirhams, charges in review |
| `GET /admin/insights/usage?from=&to=` | `report:read` | Bookings by space type and status (count, minutes), visits per business day (members, guests), active spaces |
| `GET /admin/audit?action=&entityType=&actorId=&before=&limit=` | `audit:read` (admin) | Newest first, `nextBefore` cursor; read-only |
| `GET /admin/users?q=` | `user:list` | Adds a search on name, email or phone (wildcards matched literally; a typed Libyan number such as 0912345678 also matches its stored form) |
| `POST /api/auth/admin/create-user` (Better Auth) | receptionist without `role` | Creates a `pending` subscriber at the desk; with `role` → 403 (needs `user:set-role`) |

## Phase 7 UI contract index (screens → endpoints)

| Screen | Endpoints |
|---|---|
| Sign-up, sign-in, pending approval | Better Auth `/api/auth/*`, `GET /me` |
| Subscriber home: subscription, credits, live counter | `/me/subscriptions`, `/me/attendance`, `/me/notifications` |
| Subscriber bookings | `/spaces`, `/spaces/availability`, `/spaces/:id/overtime-terms`, `/bookings*` |
| Subscriber charges and debt banner | `/me/charges` (`standing`) |
| My QR and devices | `/me/devices`, `/access/qr` |
| Reception desk: entry/exit, guests, bookings, quote | `/reception/entry|exit`, `/reception/guests`, `/reception/guest-quote`, `/reception/bookings*` |
| Reception occupancy, alerts, open visits | `/reception/occupancy`, `/reception/open-visits?flagged=true`, `/me/notifications` (`reception_alert`) |
| Reception payments and discounts | `/admin/charges*` (per staff permission) |
| Corrections and offline review | `/reception/attendance/corrections*`, `/reception/offline*`, `/reception/offline/sync` (IndexedDB queue) |
| Admin approvals, users, staff permissions, discount ceilings | `/admin/users*`, `/admin/staff/:id/permissions/*`, `/admin/staff/:id/discount-limit` |
| Admin plans, subscriptions, payments | `/admin/plans*`, `/admin/subscriptions*`, `/admin/payments*` |
| Admin spaces, locations, devices | `/admin/spaces*`, `/admin/devices*` |
| Admin tariffs and policies | `/admin/overtime/policies*`, `/admin/guest-rates*`, `/admin/settings`, `/admin/debt-exemptions*` |
| Admin charge review | `/admin/charges?state=review`, `/admin/charges/:id` (`overtimeReview`), `/approve`, `/adjustments` |
| Admin reports and privacy | `/admin/reports/finance`, `/admin/overtime/report`, `/admin/privacy/guests*` |

## Planned endpoints (later phases)

| Area | Endpoints | Phase |
|---|---|---|
| Guests | `POST /admin/guests/:id/merge` | 8 |
| Reports | CSV export, scheduled reports (basic usage report done in Phase 7) | 8 |
| Health | readiness with dependency details | 10 |
