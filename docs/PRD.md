# 360 Space — Product Requirements Document

Product owner: nardineElhasia · Last update: 2026-12-06
Source: client brief (Tamakkan Day 8), the 360 Space proposal (plan table), and the product owner's approved decisions below.

## 1. Problem

360 Space (Tanmia 360, Benghazi) runs bookings over WhatsApp and a paper list at reception. Two people have arrived for the same desk. The manager cannot see who came each day, which subscriptions are active, or how many credits remain.

## 2. Goals

- Subscribers book seats, desks and meeting rooms from their phones without double booking.
- Reception checks people in and out quickly, by QR or manual search.
- The manager runs subscriptions, payments, spaces, policies and reports without code changes.

## 3. Approved business decisions (final)

| # | Decision | Where it lives |
|---|---|---|
| D1 | Flexible booking schedule per space type (daily or time slots) | `space_types.booking_mode`, `slot_minutes`, `min/max_minutes` |
| D2 | Subscription packages configured by the admin | `plans`, `plan_credits` |
| D3 | QR attendance with manual check-in fallback | `qr_tokens`, `visits.check_in_method` |
| D4 | Subscriber data limited to name, phone, email (+ auth/operational metadata) | `user` table, no other personal fields |
| D5 | Cancellation deadlines configured by the admin | `space_types.cancellation_deadline_minutes` |
| D6 | Booking limits set per subscription plan | `plans.max_active_bookings`, `plans.max_advance_days` |
| D7 | Reception can create bookings for walk-ins when capacity allows | `bookings.source = 'reception'`, capacity trigger |
| D8 | Self-registration with admin approval | `user.approval_status` (pending → approved/rejected) |
| D9 | Full Arabic and English | `user.locale`, bilingual `name_ar/name_en` columns |
| D10 | Light and dark themes | UI (next-themes), no data impact |

## 4. Users and roles

| Role | Can do (enforced on the server) |
|---|---|
| Admin | Everything: approvals, plans, subscriptions, payments, spaces, policies, staff, devices, settings, reports, audit |
| Receptionist | Search subscribers, register walk-ins, create/cancel any booking, QR and manual check-in/out, occupancy, record resource usage. Financial operations only when the admin grants them individually: view payments, record (settling) payments, record installments, refunds, financial reports (all off by default; grant/revoke any time, effective immediately, audited) |
| Subscriber | Register, manage own profile, view approval/subscription/credits, book and cancel within policy, booking history, dynamic QR, notifications |

## 5. Reference subscription packages (seed data, editable)

| Plan | Price | Period | Meeting hours | Printing pages | Internet |
|---|---:|---|---:|---:|---:|
| Pro | 500 LYD | month | 0 | 15 | 8 Mbps |
| Advanced | 750 LYD | month | 5 | 45 | 16 Mbps |
| Ultimate | 900 LYD | month | 20 | 60 | 24 Mbps |
| Daily | 50 LYD | day | 0 | 0 | 12 Mbps |

## 6. Functional requirements

- **Accounts:** self-registration (name, phone, email, password) → pending; admin approves/rejects; suspension via ban; staff accounts created by admin.
- **Subscriptions:** activate, renew, suspend, expire; manual payments and refunds; credit grants, monthly renewal, usage, audited adjustments; plan snapshot keeps historical prices.
- **Spaces and bookings:** admin-defined types and spaces; availability by date; daily and slot bookings; plan and policy limits; cancellation deadline; walk-in bookings; lifecycle confirmed → checked_in → completed / cancelled / expired / no_show.
- **Access:** dynamic QR (30 s, single use, no personal data) issued only to an approved subscriber device (default limit 1 per person, setting `access.maxSubscriberDevices`; revoke/replace by admin, revocation effective immediately); explicit ENTRY and EXIT at configured access points (site → floor → zone); one open visit per person; exit never blocked by membership status; manual entry/exit by reception, audited; a door is reported open only on hardware confirmation.
- **Walk-in guests:** reception records a guest (name, phone, optional email) without creating a login account; guest bookings are paid as a day pass (payment linked to the booking); duplicate guest records can be merged; inactive guest data is anonymized after `retention.guestInactiveMonths`.
- **Credit rollover:** per plan credit type `none` (default) / `limited` (up to `rollover_max`) / `full`, optional validity days; the policy is frozen in the subscription's plan snapshot; carried credit is granted once to the renewal.
- **Cancellation:** before the space type's deadline credits are restored once (never more than the booking consumed); late cancellation by staff restores credit only if `space_types.late_cancellation_restores_credit`; no-show after `booking.noShowGraceMinutes` keeps the charge; rescheduling = cancel + new linked booking; money refunds are separate payment records.
- **Notifications (in-app):** approval, booking confirmed/cancelled, 15-minute expiry alert, booking expired, subscription expiring/expired, low credits, reception alerts.
- **Reports:** daily attendance, occupancy, bookings, payments, credit usage; CSV export; audit log.

## 7. Non-functional requirements

Arabic RTL and English LTR · light/dark · mobile-first subscriber UI, desktop reception UI · WCAG 2.2 AA target · OWASP ASVS-guided security · server-side validation and authorization · ACID transactions for bookings and credits · automated tests.

## 8. Constraints

Build budget 5,000 LYD and running budget 200 LYD/month (infrastructure; development quoted separately) · 1 USD = 11.3 LYD · ~120 subscribers, 2 receptionists, 1 manager, ~60 bookings on a busy day · nothing business-related hard-coded · no online payment, SMS, WhatsApp or paid email without approval.

## 9. Acceptance criteria (testable)

1. Two simultaneous requests for the last place: exactly one succeeds, the other gets 409.
2. A pending or rejected account cannot book or check in.
3. A QR token works once, within 30 seconds, and contains no personal data.
4. A person cannot have two open visits or two overlapping active bookings of the same space type (a desk and a meeting room at the same time is allowed; confirmed by the product owner 2026-12-06).
5. Credit balances never go negative; every change is a ledger row.
6. A cancellation after the space type's deadline is refused for subscribers.
7. A subscriber can never call a receptionist or admin endpoint (403).
8. Every page works in Arabic (RTL) and English (LTR), light and dark.

## 10. Assumptions (documented, change without code)

- Monthly plans last 30 days; credits renew monthly (`plan_credits.renewal`).
- Booking limits per plan are empty (unlimited) until the admin sets them.
- Opening hours 08:00–22:00 Africa/Tripoli (setting `openingHours`).
- Meeting rooms are booked as a whole (capacity 1), 30-minute slots, 30–240 minutes.
- Walk-ins are guest records (no account, no password), paid per day pass; they can later self-register as subscribers (architecture hardening, 2026-12-07).
- Overtime (Phase 6): billed only with an active tariff (`overtime_policies`) frozen into the booking when it is made and shown before confirming (`GET /spaces/:id/overtime-terms`). Defaults when the admin creates a tariff: notice 15 min, unit 1 min, no grace, half-up rounding; no tariff is seeded, so nothing is billed until the admin sets a rate.
- Guest prices are **not** assumed (Phase 6 closure, approved): day pass and room fees are admin tariffs in `guest_rates` (global, per space type or per space; room fee per duration unit). No tariff → no ticket. The price is copied into the charge at issue (`guest_rate_id`); a new tariff retires the old one and never changes past charges. Reception sees price and availability before confirming.
- Overtime tariffs per space type and plan with a documented priority; unit 1 minute by default (5, 15, 30 or any 1–240); explained before booking; server time; 3-decimal LYD (integer dirhams).
- **Auto-billing cap (mandatory):** no tariff without a cap (minutes, amount, or both). At the first cap: automatic billing stops, the charge goes to review (no payment before approval), the person and reception are notified, the visit stays open (no fake exit); admins correct to actual use with an audited adjustment — the cap is not a waiver.
- Receptionist discounts: per-staff ceiling in percent set by the admin (default 0), plus the `charge.discount` permission (off by default); reason mandatory; original, discount and final amounts kept; the ceiling is cumulative per charge and holds under concurrency.
- Unpaid charges (`charges.unpaidPolicy`): grace days, amount threshold, mode `allow` / `warn` / `block_bookings` / `block_entry` / `block_both` (default `warn`), per-subscriber exemptions (`debt_exemptions`). The restriction and the amount are explained. **Exit is never blocked.**
- Open visits at closing (per-location hours, closed dates): flagged once for review, person and reception notified once; no automatic or fake exit; authorized staff record the departure with a reason and the charge is recomputed.
- Guest retention: inactive guests (`retention.guestInactiveMonths`) are anonymized by a daily job (`retention.guestAnonymization`: `off` / `dry_run` default / `apply`); guests with unpaid, disputed or pending financial items are kept with minimal data and reconsidered daily until settled.
- Scheduled jobs run in UTC; "daily" jobs run at local Africa/Tripoli times (03:00 cleanup, 09:00 renewal reminders).
