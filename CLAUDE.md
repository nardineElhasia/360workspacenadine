# 360workspacenadine

360 Space coworking management system (Tanmia 360, Benghazi): registration with approval, subscriptions and credits, bookings, QR/manual attendance, reception, reports. Real functional app, not a mock.

Code standards: @AGENTS.md

## Working agreement (product owner: nardineElhasia)

- Act as architect + full-stack/DB/security/QA/UI engineer. Work autonomously: decide technical matters, implement, test, document; do not stop at plans.
- Ask only for: paid services, destructive operations (deleting data, resetting a database), production deployment, hardware purchases, or changes to business requirements.
- The 10 business decisions in `docs/PRD.md` §3 are approved: never re-ask.
- Never invent requirements, test results, integrations or completed work. Hardware integration stays behind interfaces with labelled simulators until verified on real hardware.
- Work only in this repository; never modify the Tamakkan course repository.
- Phases 1–10 run in order (`docs/PROGRESS.md`). At each phase end: concise **Arabic** report (what, decisions, files, real test results, issues, assumptions, git status, next phase), then continue.
- Keep output concise; reuse docs instead of re-investigating.

## Stack

Turborepo monorepo, npm workspaces, scope `@360workspacenadine/*`.

- `apps/web`: Next.js (App Router), React, Tailwind, shadcn (Base UI), TanStack Query (to add when needed)
- `apps/server`: Hono on Node — routes → services → DB
- `packages/auth`: Better Auth (Drizzle adapter, admin plugin, roles in `permissions.ts`)
- `packages/db`: PostgreSQL 18 + Drizzle ORM 1.0-rc, migrations, seed, integrity tests
- `packages/ui`: shared shadcn components · `packages/config`: TS config
- Env vars: varlock (`.env.schema`); local DB via Postgres.app (`workspace360_dev`, `workspace360_test`)

## Commands

- `npm run dev` / `dev:web` / `dev:server`
- `npm run check` / `fix` (Ultracite/Biome) · `npm run check-types` · `npm test` · `npm run build`
- `npm run db:generate -- --name=<change>` · `npm run db:migrate` · `npm run db:seed` · `npm run db:studio`

## Rules

- Spaces, plans, prices, capacities, policies and settings are data, never hard-coded.
- Business rules live in server services and are backed by DB constraints; never rely on the UI.
- Versioned migrations only; never `db:push`, never edit an applied migration (add a new one), never reset or delete dev data without approval.
- Money in integer dirhams; timestamps `timestamptz`.
- Never edit generated `src/env.ts` files or `packages/db/src/migrations/*/snapshot.json`.
- Feature branches for substantial work; small commits; keep `main` green (lint, types, tests, build). Lefthook runs `ultracite fix` on commit. Never commit `.env` or secrets.

## Docs

`docs/PRD.md` · `ARCHITECTURE.md` · `DATABASE.md` · `API.md` · `SECURITY.md` · `DECISIONS.md` · `PROGRESS.md` · `TESTING.md`. Course submission (frozen): `docs/day-08/architecture-studio/nardineElhasia/design.md`.
