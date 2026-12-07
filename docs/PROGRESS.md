# Progress

Last update: 2026-12-07

| Phase | Status | Notes |
|---|---|---|
| 1 Foundation audit | ✅ Done | Lint/types/build clean, Lefthook installed, scope renamed (commit 59baff0) |
| 2 Architecture and database | ✅ Done | 18 tables, 3 migrations, seed, 14 DB integrity tests passing |
| 3 Authentication and authorization | ✅ Done | Approval gate, role guards, admin approval API, 19 API tests |
| Audit Architecture and database | ✅ Done | 16 findings (0 critical), 10 fixed, 2 migrations, 20 diagrams rendered to SVG |
| Hardening Architecture and database | ✅ Done | 18 → 24 tables, migration `architecture_hardening`, job queue + worker, 53 DB + 35 server tests, 29 diagrams in a self-contained viewer |
| 4 Subscription management | ✅ Done | Plans API, subscription lifecycle, payments/refunds, credits (grant, cycles, usage, adjustments), self-service, 18 API tests |
| 4b Receptionist financial permissions | ✅ Done | Per-user grants, admin-managed, immediate, audited; UI in Phase 7 admin staff screen |
| 5 Space and booking engine | ✅ Done | Spaces/types admin, availability, member and reception bookings, guests and day passes, cancellation with bounded restoration, atomic reschedule, 12 API tests |
| 6 Attendance, access control and overtime billing | ✅ Done (awaiting review) | 25 → 31 tables, 2 migrations, QR/manual/offline attendance, overtime tariffs, sessions and charges, corrections, 7 new staff permissions, 30 new tests (DB 59, server 94), 41 diagrams |
| 7 Interface and design system | ⏸ Waiting for Phase 6 review | Includes admin staff screen to grant/revoke receptionist financial permissions |
| 8 Notifications and reporting | ☐ | |
| 9 Final quality audit | ☐ | |
| 10 Production readiness | ☐ | No deployment without approval |

## Phase 3 checklist

- [x] Sign-up form collects phone; new accounts start `pending`
- [x] Block business endpoints for pending/rejected/banned users (403)
- [x] Admin approve/reject endpoints + notification + audit log
- [x] Permission middleware for Hono routes; `/api/v1/health`
- [x] Bootstrap first admin (`npm run admin:create -w server`); staff accounts via Better Auth `admin/create-user` (auto-approved)
- [x] Rate limiting, CORS methods (PATCH/DELETE), error format
- [x] Auth/authorization integration tests (19)
- [ ] Dev seed users with fixed credentials: not added (would put known passwords in the repo); use `admin:create`

## Known open items

- `@emnapi/runtime` extraneous in node_modules (harmless; `npm prune` clears it).
- API rate limiter is in-memory (single server process); move to a shared store if the server is ever scaled out.
- UI strings are English only until Phase 7 (Arabic/English i18n).
- Real doors/turnstiles/scanners not tested (simulator only); `door-confirmed` exists for verified hardware.
- Closing-time automatic exit and guest anonymization jobs are not implemented yet.
- Overtime without a cap continues until exit or staff vacate; reception sees it on the occupancy board.
- Course design doc (`docs/day-08/...`) is the submitted version; `docs/ARCHITECTURE.md` is the living one.
