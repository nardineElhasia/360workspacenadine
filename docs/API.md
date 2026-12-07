# API

Base: `/api/v1` (Hono, `apps/server`). Auth: Better Auth at `/api/auth/*` (session cookie). Devices: `Authorization: Device <key>`.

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

## Planned endpoints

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
