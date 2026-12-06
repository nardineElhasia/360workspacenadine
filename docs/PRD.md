# 360 Space — Product Requirements Document

> Newly prepared PRD (not a recovered Day 3 submission). Cross-checked against the official client brief:
> `mosabsomaer/tamakkan/day-08/architecture-studio/brief.md`.
> Tags: **[M]** mandatory, from the brief · **[P]** proposed addition, beyond the brief.

## 1. Problem

360 Space needs a centralized digital management system to replace manual booking and attendance processes, prevent double bookings, and improve workspace operations.

Client's words: subscribers book over WhatsApp, reception keeps a paper list, and twice this month two people came for the same desk.

## 2. Objectives

- Simplify workspace reservations. **[M]**
- Prevent bookings beyond available capacity. **[M]**
- Digitize subscriber and attendance management. **[M]**
- Provide administrators with operational reports. **[P]** (the brief asks only to "see who came each day")

## 3. Users

- Admin (the manager): manages spaces, subscribers, capacities, bookings and reports. **[M]**
- Receptionist (two at launch): verifies reservations and registers attendance. **[M]**
- Subscriber (about 120): views available spaces, makes reservations and manages personal bookings. **[M]**

## 4. Pages

| Page | Tag |
|---|---|
| Login | [M] |
| Subscriber dashboard | [P] |
| Available spaces | [M] |
| Booking form | [M] |
| My bookings | [P] |
| Digital membership QR code | [P] (check-in method left open by the client) |
| Receptionist dashboard | [M] |
| QR check-in | [M] check-in · [P] QR method |
| Admin dashboard | [M] |
| Subscriber management | [M] |
| Space management | [M] |
| Booking management | [P] |
| Attendance history | [M] daily view · [P] history |
| Reports | [P] |

## 5. Functional Requirements

### Authentication and Authorization
- Secure authentication using Better Auth. **[M]**
- Role-based permissions for admin, receptionist and subscriber. **[M]**
- Admin-managed subscriber accounts. **[M]**

### Space Management
- Create, update and deactivate spaces. **[M]**
- Support seats, desks and meeting rooms. **[M]**
- Configurable capacity and availability. **[M]**
- Preserve historical booking records. **[P]**

### Booking Management
- View available spaces by date. **[M]**
- Create **[M]** and cancel **[P]** eligible reservations.
- Prevent double bookings and capacity violations. **[M]**
- Display booking confirmations and validation errors. **[M]**

### Attendance Management
- Unique digital membership QR code for each subscriber. **[P]**
- Receptionist scans the QR code and verifies the reservation before recording attendance. **[M]** check-in · **[P]** QR
- Prevent duplicate check-ins for the same booking. **[M]**
- Maintain attendance history. **[P]**

### Administration and Reporting
- Manage subscriber accounts **[M]** and membership status **[P]**.
- View daily bookings and attendance. **[M]**
- Monitor space occupancy. **[P]**
- Filter records by date and space. **[P]**
- Export operational reports as CSV. **[P]**

## 6. Non-Functional Requirements

- Arabic and English support with RTL and LTR. **[P]**
- Responsive mobile-first design. **[M]** (subscribers book from their phones)
- WCAG 2.2 AA accessibility target. **[P]**
- Secure server-side validation. **[M]**
- Database transactions for concurrent bookings. **[M]**
- Proper error handling. **[M]**
- Automated testing. **[P]**
- Modular and maintainable architecture. **[P]**

## 7. Technical Stack

Next.js · TypeScript · Tailwind CSS · shadcn/ui · Hono REST API · Zod · TanStack Query · PostgreSQL · Drizzle ORM · Better Auth · Turborepo

Note: TanStack Query is listed but not yet installed in this repository.

## 8. Constraints

- Maximum build (setup and services) budget: 5,000 LYD. **[M]**
- Maximum monthly operating budget: 200 LYD. **[M]**
- Exchange rate for budgeting: 1 USD = 11.3 LYD. **[M]**
- Approximately 120 subscribers, two receptionists and one manager initially; about 60 bookings on a busy day. **[M]**
- Spaces, capacities and subscribers must be configurable, never hardcoded. **[M]**
- No online payment integration in the initial release. **[P]**

## 9. Acceptance Criteria

- Reservations are stored in PostgreSQL.
- Invalid requests are rejected.
- Concurrent reservations never exceed capacity.
- QR check-in records attendance correctly.
- Administrators can view daily attendance.
- Unauthorized users cannot access restricted operations.

## 10. Open questions (not answered by this PRD or the brief)

These are gaps, not decisions. The design states the assumption it uses for each one.

1. **Booking unit:** a whole day, or time slots? This matters most for meeting rooms.
2. **Subscription plans:** do plans exist, what do they limit, and how is payment recorded? Payment is offline.
3. **ID number:** is a national ID stored, and who may see it?
4. **Cancellation window:** until when may a subscriber cancel?
5. **Booking limits:** how many bookings may one subscriber hold per day, and how far ahead?
6. **Walk-ins:** can a subscriber who arrives without a booking be checked in?
