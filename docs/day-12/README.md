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

## Verification (local, run on 2026-12-10)

- Valid commit: hooks `block-sensitive-files` + `ultracite` passed.
- Staged `.env.production`, `credentials.json`, `.data/a`: commit rejected (BLOCKED lines). `.env.schema` / `.env.example` allowed.
- Invalid code (`var`, `console.log`): `ultracite check` fails.
- Push to `main` / `development` (local bare remote): rejected by `block-protected-branches`; push of a feature branch passed.
- Workflow YAML parses; `lefthook validate` OK; `npm run check` and `npm run check-types` green.

## GitHub evidence

| PR | Branch → base | Content | CI |
| --- | --- | --- | --- |
| [#1](https://github.com/nardineElhasia/360workspacenadine/pull/1) | `ci/day12-ship` → `development` | CI, Lefthook guards, branch-protection script, `pr-description` skill | green: lint, types, tests, build, Branch flow ([run](https://github.com/nardineElhasia/360workspacenadine/actions/runs/48578657521)) |
| [#2](https://github.com/nardineElhasia/360workspacenadine/pull/2) | `feat/day12-submission` → `development` | Day 11 booking assistant, design system, 360 Assistant, subscriber typography (Space Grotesk + Alexandria), eval evidence, Day 12 docs | see PR checks |

- The first CI run failed because the workflow created only a hard-coded list of test databases; fixed by creating every `workspace360_*_test` database referenced by the code (`ci.yml`, "Create isolated test databases").
- `development` was created from `main` (same commit) and pushed once with `--no-verify`, the single intended exception to the push guard.
- Fonts in the pushed history: only `Alexandria-Variable.woff2` and `SpaceGrotesk-Variable.woff2` (both SIL OFL). No Bespoke Stencil binary. A scan of `main..HEAD` found no `.env`, credential, key or `.data` files; the only token-shaped strings are fake test fixtures.
- Why #2 is large: its commits build on each other (Day 11 → design → assistant → typography), so they cannot be reviewed as independent PRs; CI/tooling was split out into #1. #2 also carries #1's content so CI runs on it.

## Official exercise results (2026-12-10)

| Step | Result |
| --- | --- |
| Green CI | PR #1 and PR #2: Lint, types, tests, build + Branch flow all pass ([#1 run](https://github.com/nardineElhasia/360workspacenadine/actions/runs/48578657521), [#2 run](https://github.com/nardineElhasia/360workspacenadine/actions/runs/48579474844)) |
| Red CI | [PR #3](https://github.com/nardineElhasia/360workspacenadine/pull/3), branch `test/ci-red-demo` (deliberate `error TS2322` in `apps/web/src/lib/ci-demo.ts`): TypeScript step failed ([run](https://github.com/nardineElhasia/360workspacenadine/actions/runs/48580359942)) |
| Failing PR cannot merge | **Not achievable yet.** GitHub reported `mergeStateStatus: UNSTABLE, mergeable: MERGEABLE`: nothing blocked the merge button |
| Fix to green | Reverted the error: CI green, `mergeStateStatus: CLEAN` ([run](https://github.com/nardineElhasia/360workspacenadine/actions/runs/48580707164)). PR #3 closed without merging |
| Branch protection | `PUT /branches/{development,main}/protection` and rulesets both return **HTTP 403: Upgrade to GitHub Pro or make this repository public**. Nothing was changed |
| PR description skill | `.claude/skills/pr-description/SKILL.md` used for #1, #2 and #3 |

Notes: the red commit needed `--no-verify` locally because Lefthook (pre-push types check) would otherwise block it; this bypassed a local hook only, never GitHub protection.

## Remaining blockers

1. **Branch protection / required checks:** needs GitHub Pro (or Team) for this private repo, or making it public. Both are the owner's decision (public would expose the repository). Afterwards run `scripts/branch-protection.sh nardineElhasia/360workspacenadine`, then re-run the red-PR demo to confirm the merge button is blocked.
2. **"Both repositories":** this project is one monorepo; only `nardineElhasia/360workspacenadine` was configured. The second repository intended by the trainer (probably the course repository) was not touched, per the project rule never to modify it. Please name it if it should be set up.
3. Merging #1 and #2 into `development` and later `development` → `main` awaits approval.
