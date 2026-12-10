---
name: pr-description
description: Write an accurate pull request title and description from real Git evidence (diff, commits, tests actually run). Use when opening or updating a PR, or when asked to "describe this PR".
---

# PR description

Write the description only after gathering evidence. Never describe changes, checks or results you did not see.

## 1. Gather Git evidence

Run, against the PR's base branch (usually `development`):

```sh
git fetch origin
git log --oneline origin/<base>..HEAD
git diff --stat origin/<base>...HEAD
git diff origin/<base>...HEAD -- <paths worth reading>
git status --short
```

Note files changed, lines added/removed, commit subjects, and any migrations, config, CI or dependency changes.

## 2. Check size and scope

- One PR = one purpose. If the diff mixes unrelated work (for example CI plus UI), say so and split it into focused PRs before writing.
- Flag a PR over roughly 400 changed lines or 15 files, and explain why it cannot be smaller (or split it).
- Check the diff for files that must not be there: `.env*`, credentials, `.data`, restricted fonts or other licensed binaries, generated output.

## 3. Title

Imperative, under 70 characters, one purpose: `ci: add GitHub Actions and Lefthook guards`. Use the repo's commit prefixes (`feat`, `fix`, `ci`, `docs`, `chore`).

## 4. Body (these headings, in this order)

### What
What the PR does, in a few bullets. Name files or areas, not vague themes.

### Why
The problem or requirement behind it. Link the issue, day/task or decision doc.

### What does not change
Behaviour, data, schema, UI, permissions or settings a reviewer might worry about but that stay the same. Mention remote settings if untouched.

### How I checked it
Only checks actually run, with the command and the result (counts, CI job names, screenshots). Link the CI run when it exists.

### Not checked
Anything not run or not provable here: live AI evaluations, browser E2E, production behaviour, settings that need admin rights, plan limits. Be explicit; an empty section is a red flag.

## 5. Finish

- End the body with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- Open the PR as a normal PR against the intended base. Never target `main` from a feature branch (flow: feature → development → main).
- Do not merge it yourself.
