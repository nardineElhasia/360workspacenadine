# Deploying to Vercel (Services) — preparation

One Vercel project, one domain, two services from the monorepo (`vercel.json`):

| Service | Root | Serves |
| --- | --- | --- |
| `web` | `apps/web` (Next.js) | everything except `/api/*` |
| `api` | `apps/server` (Hono, `src/index.ts`, default-exported app) | `/api/*` |

Vercel keeps the original path when it rewrites to a service, and the Hono app already serves under `/api` (`/api/auth/*`, `/api/v1/*`, `/api/cron/jobs`), so no prefix is added or stripped. The browser, Better Auth and the API share one origin: cookies stay first-party (`Secure`, `HttpOnly`, `SameSite=Lax`) and CORS only has to allow that origin.

## What changed in the code

- `apps/server/src/index.ts` exports the Hono app. The local `serve()` and the in-process worker run only when `VERCEL` is unset (local dev and `npm start` are unchanged).
- Scheduled jobs: serverless functions cannot run a background loop, so `GET /api/cron/jobs` (bearer `CRON_SECRET`, constant-time check, 503 if no secret, 401 if wrong) enqueues what is due and runs up to 5 batches. It is idempotent (dedupe keys + leases). Two triggers:
  1. Vercel Cron in `vercel.json`: once a day (`0 3 * * *`), the Hobby limit (Hobby cannot run more often than daily; hourly+ expressions fail the deploy).
  2. `.github/workflows/jobs-tick.yml`: every 5 minutes from GitHub Actions (free on public repos), active only when the secrets `JOBS_URL` and `CRON_SECRET` exist. The sweeps are meant to run every 1–5 minutes, so this is the practical free scheduler. GitHub's schedule is best-effort, not exact.
- 360 Assistant and the AI Booking Playground stay **off in production**: the web build omits them (`NODE_ENV=production`) and the server never mounts `/api/v1/dev/*`. The Claude Agent SDK is a dev dependency and is not in the server bundle (checked: `dist/index.mjs` has no `agent-sdk` / `assistant-turn`). No Claude/Anthropic variable is needed or should be set. See "Assistant" below.

## Environment variables

Set in Vercel → Project → Settings → Environment Variables (Production; Preview needs its own values). Replace `<domain>` with the production URL, e.g. `https://360space.vercel.app`.

| Variable | Used by | Value |
| --- | --- | --- |
| `DATABASE_URL` | api | Neon **pooled** connection string, `?sslmode=require` |
| `BETTER_AUTH_SECRET` | api | random, ≥ 32 chars (`openssl rand -base64 48`) — never reuse the local one |
| `BETTER_AUTH_URL` | api | `https://<domain>` |
| `CORS_ORIGIN` | api | `https://<domain>` (single origin) |
| `TRUSTED_PROXY_HOPS` | api | `1` (Vercel's proxy; the client IP is then taken correctly) |
| `CRON_SECRET` | api | random, ≥ 32 chars |
| `NEXT_PUBLIC_SERVER_URL` | web (build time) | `https://<domain>` |
| `NODE_ENV` | both | `production` (Vercel sets it) |

GitHub → Settings → Secrets and variables → Actions (only for the 5-minute scheduler): `JOBS_URL` = `https://<domain>/api/cron/jobs`, `CRON_SECRET` = same value as in Vercel.

Do **not** set `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY` or anything from `.env.day11`.

## Database (free): Neon

1. Create a free Neon project (Vercel Marketplace → Neon, or neon.tech), region closest to Libya/EU. Copy the **pooled** URL.
2. From your machine (do not commit the URL; use a shell variable for one command at a time):
   - `DATABASE_URL='<neon url>' npm run db:migrate -w @360workspacenadine/db` — applies the versioned migrations only (never `db:push`).
   - `DATABASE_URL='<neon url>' npm run db:seed -w @360workspacenadine/db` — idempotent reference data (plans, spaces, settings); never overwrites admin edits.
   - Demo accounts (optional, for the demonstration): `DATABASE_URL='<neon url>' npm run dev:accounts -w server` creates `admin@`, `reception@`, `member@360space.test` with random passwords printed once (not stored). Delete or change them after the demo. The script refuses `NODE_ENV=production`, so run it from your shell, not from Vercel.
3. Neon free tier scales to zero: the first request after idle takes a moment.

## Manual setup steps

1. In Vercel: Add New Project → import `nardineElhasia/360workspacenadine`; framework preset "Services" (it detected `apps/web` and `apps/server`). Production branch `main`.
2. Add the variables above, deploy, then check `https://<domain>/api/v1/health` → `{"database":"up","status":"ok"}`.
3. Run migrations and seed (above) **before** first sign-in; create the first admin with `npm run admin:create -w server` against the same `DATABASE_URL`, or use the demo accounts.
4. Add the two GitHub secrets for the 5-minute scheduler and run "Jobs tick" once manually (workflow_dispatch) to confirm HTTP 200.
5. Set the real domain in `BETTER_AUTH_URL`, `CORS_ORIGIN` and `NEXT_PUBLIC_SERVER_URL` if you add a custom domain, then redeploy (the public one is baked into the web build).
6. Branch protection and CI are unchanged: Vercel deploys from `main` after the protected PR flow; it does not bypass it.

## Assistant on the hosted demo

Left disabled on purpose. It uses the Claude Agent SDK, which launches a local Claude Code process with a developer token — not suitable for serverless and not acceptable to expose publicly. Enabling it on Vercel needs a decision: an `ANTHROPIC_API_KEY` (paid usage), a port of the assistant turn to the Messages API (the 9 read-only tools and the grounding guard can be reused), per-user rate and spend limits, and a production feature flag. Until approved, the hosted demo shows the rest of the app and the assistant remains local-only.

## Not verified here

- The Services schema (`services` + top-level `rewrites`) follows Vercel's docs; the `hono` framework slug, the `src/index.ts` entrypoint and `crons` together with `services` were inferred, not deployed. If the import screen rejects a key, adjust `vercel.json` (the app code does not change).
- No deployment was made, no account was created, no paid plan was activated.
