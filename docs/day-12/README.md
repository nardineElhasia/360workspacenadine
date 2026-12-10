# Day 12 — Ship: branches, pull requests, CI and Lefthook

## Branch flow

```
feat/* or fix/*  --PR + CI-->  development (staging)  --PR + CI-->  main (production)
```

- `development` was created locally from `main` (not pushed yet). Existing feature branches are untouched.
- Nobody pushes directly to `development` or `main` (hook locally, branch protection on GitHub).
- PRs into `main` must come from `development` (CI job **Branch flow**).

## Local hooks (Lefthook, `lefthook.yml`)

Install once per clone: `npx lefthook install`.

| Hook | Job | What it does |
| --- | --- | --- |
| pre-commit | `block-sensitive-files` (`scripts/guard-secrets.sh`) | Rejects `.env`, `.env.*`, `*.env`, `credentials*`, private keys, `*.data` / `.data/`. Allows `.env.schema` and `.env.example`. |
| pre-commit | `ultracite` | `ultracite fix` (Biome) on staged supported files, re-stages fixes. |
| pre-push | `block-protected-branches` (`scripts/guard-push.sh`) | Rejects any push whose remote ref is `main` or `development`. |
| pre-push | `lint`, `types` | `npm run check`, `npm run check-types`. |

Tests and build are left to CI (the DB tests need Postgres) to keep pushes fast. npm workspaces are kept; no Bun migration.

## CI (`.github/workflows/ci.yml`)

Runs on pull requests targeting `development` and `main`:

1. `npm ci` (reproducible, uses `package-lock.json`, Node 24).
2. `npm run check` (Biome lint + format), `npm run check-types`.
3. Isolated Postgres 18 service; the throwaway `workspace360_*_test` databases are created, then `npm test` (web, db, server unit/integration).
4. `npm run build`.
5. **Branch flow** job.

No secrets are used: env values are non-secret placeholders. Live AI evals (`eval:day11`, `eval:assistant`) and the browser E2E suite are **not** run in CI.

## Branch protection (prepared, NOT applied)

`scripts/branch-protection.sh owner/repo` sets, for `development` and `main`: PR required, required checks (`Lint, types, tests, build`, `Branch flow`) up to date, admins included, no force push, no deletion, conversations resolved. Required approvals = 0 (solo project; raise when a reviewer exists).

Limitations: branch protection on a **private** repo needs GitHub Pro/Team (free private repos can't enforce it; public repos can). The script needs a repo-admin token. The check names must have run once before GitHub lets you require them.

## Remaining GitHub steps (after approval)

1. Decide on the Bespoke Stencil font licence (FFL) before pushing if the repo is public.
2. `git push -u origin development` (one-time branch creation, with hooks bypassed or via `--no-verify`, since the guard blocks it — creation of the protected branch is the one intended exception), then `git push origin feat/day12-ship`.
3. Open PR `feat/day12-ship` → `development`; confirm CI is green.
4. Run `scripts/branch-protection.sh nardineElhasia/360workspacenadine`.
5. Set `development` as the default target for PRs; later PR `development` → `main`.

## Verification (local, run on 2026-12-10)

- Valid commit: hooks `block-sensitive-files` + `ultracite` passed.
- Staged `.env.production`, `credentials.json`, `.data/a`: commit rejected (BLOCKED lines). `.env.schema` / `.env.example` allowed.
- Invalid code (`var`, `console.log`): `ultracite check` fails.
- Push to `main` / `development` (local bare remote): rejected by `block-protected-branches`; push of a feature branch passed.
- Workflow YAML parses; `lefthook validate` OK; `npm run check` and `npm run check-types` green.
