# 360workspacenadine

360 Space coworking booking system (Tanmia 360, Benghazi). Trainee project for Tamakkan cohort 1.

Code standards: @AGENTS.md

## Stack

Turborepo monorepo, npm workspaces, scope `@360workspacenadine/*`.

- `apps/web`: Next.js (App Router), React, Tailwind, shadcn (Base UI)
- `apps/server`: Hono on Node
- `packages/auth`: Better Auth (Drizzle adapter)
- `packages/db`: PostgreSQL + Drizzle ORM
- `packages/ui`: shared shadcn components
- `packages/config`: shared TypeScript config
- Env vars: varlock (`npm run env:generate`)

## Commands

- `npm run dev` / `dev:web` / `dev:server`
- `npm run check-types`
- `npm run check` / `npm run fix`: Ultracite (Biome)
- `npm run db:push` / `db:generate` / `db:migrate` / `db:studio`

## Rules

- Spaces, capacities and subscribers are admin-entered data, never hard-coded.
- Bookings must prevent double-booking on the server, not only in the UI.
- Do not deploy, create paid services, or add business features unless asked.
- Use the installed skills and MCP servers (context7, shadcn, better-auth, next-devtools, better-t-stack); do not reinstall tools.
- Commit only when asked. A Lefthook pre-commit hook runs `ultracite fix`.
- Never edit generated `src/env.ts` files (varlock codegen); change `.env.schema` instead. `.env` files are git-ignored.
- Requirements: `docs/PRD.md`. Architecture: `docs/day-08/architecture-studio/nardineElhasia/design.md`.
