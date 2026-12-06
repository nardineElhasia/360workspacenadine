# API

Base: `/api/v1` (Hono, `apps/server`). Auth: Better Auth at `/api/auth/*` (session cookie). Devices: `Authorization: Device <key>`.

Status: **contract draft — endpoints implemented from Phase 3 onward.** An OpenAPI document will be generated from the Zod schemas.

## Conventions

- JSON bodies validated with Zod; unknown fields rejected.
- Errors: `{ "error": { "code": "BOOKING_CAPACITY", "message": "…" } }` with codes 400, 401, 403, 404, 409, 429, 500, 503 (see ARCHITECTURE.md).
- Lists: `?limit=` (max 100) `&cursor=`; filters as query params; responses `{ items, nextCursor }`.
- Times in ISO 8601 with offset; money as integer dirhams.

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
| Access | `POST /access/qr`, `POST /access/scan`, `POST /reception/check-in`, `/check-out`, `GET /occupancy` | attendance:* |
| Devices | `POST/PATCH /admin/devices` | device:manage |
| Reports | `GET /admin/reports/*`, `GET /admin/reports/*.csv`, `GET /admin/audit` | report:* / audit:read |
| Settings | `GET/PATCH /admin/settings` | settings:manage |
