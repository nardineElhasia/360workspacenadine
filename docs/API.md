# API

Base: `/api/v1` (Hono, `apps/server`). Auth: Better Auth at `/api/auth/*` (session cookie). Devices: `X-Device-Key: <key>` (shown once at creation/rotation).

Status: **Phase 3 endpoints implemented** (health, me, user approval); the rest is the planned contract. An OpenAPI document will be generated from the Zod schemas.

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

Sign-up: `POST /api/auth/sign-up/email` with `{name,email,password,phone,locale?}`; phone is normalized (spaces/dashes removed) and must match `+?[0-9]{7,15}`; `role`/`approvalStatus` in the body are refused (400).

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

Guest bookings (`POST /reception/bookings` with `guestId`) now create a charge at the admin's price (`guests.policy`; 409 if unset) with optional `discountDirham` and `payment`.

## Planned endpoints (later phases)

| Area | Endpoints | Permission |
|---|---|---|
| Health | `GET /health` (app + DB) | public |
| Me | `GET /me`, `PATCH /me`, `GET /me/subscription`, `GET /me/credits`, `GET /me/notifications` | signed in |
| Approval | `GET /admin/users?approval=pending`, `POST /admin/users/:id/approve`, `/reject` | user:update |
| Plans | `GET /plans`, `POST/PATCH /admin/plans` | plan:read / plan:manage |
| Subscriptions | `POST /admin/subscriptions`, `/:id/activate`, `/renew`, `/suspend`, `/cancel`, `POST /subscriptions/:id/usage` | subscription:manage / record-usage |
| Payments | `POST /admin/subscriptions/:id/payments`, `GET /admin/payments` | payment:create / read |
| Spaces | `GET /spaces`, `GET /spaces/availability?date=`, `POST/PATCH /admin/spaces`, `/admin/space-types` | space:read / manage |
| Bookings | `POST /bookings`, `DELETE /bookings/:id`, `GET /bookings`, `POST /reception/bookings` | booking:* |
| Access | `POST /access/qr` (signed by the enrolled device), `POST /access/scan` (access-point key; direction from the access point), `POST /access/events/:id/door-confirmed` (hardware only), `POST /reception/entry`, `/reception/exit`, `GET /occupancy?zone=` | attendance:* |
| Subscriber devices | `POST /me/devices` (public key JWK), `GET /me/devices`, `GET /admin/subscriber-devices?status=pending`, `POST /admin/subscriber-devices/:id/approve`, `/revoke` | signed in / device:manage |
| Guests | `GET /reception/guests?q=`, `POST /reception/guests`, `POST /admin/guests/:id/merge` | booking:create-any / user:update |
| Locations | `GET /locations`, `POST/PATCH /admin/locations`, `/admin/access-points` | space:manage |
| Devices | `POST/PATCH /admin/devices` | device:manage |
| Reports | `GET /admin/reports/*`, `GET /admin/reports/*.csv`, `GET /admin/audit` | report:* / audit:read |
| Settings | `GET/PATCH /admin/settings` | settings:manage |
