# Day 11 evaluation set

- `cases.json`: 10 booking requests with expected drafts. They were written before the baseline and follow the booking contract and the dev-database space rules (snapshot 2026-12-09).
- `results-<label>.json`: one sanitised actual run each. A run file holds its metadata (model, SDK, evaluation date, timezone, prompt and schema fingerprints, the exact system prompt), and, for every case, the input, expected result, actual draft or error, errors with their class, pass/fail, time and cost. Every stored string goes through `redact()`.

| File | What it is |
|---|---|
| `results-baseline.json` | The implementation as it was (prompt without the catalog; schema rule "null ⇔ listed") |
| `results-after-v1.json` | Iteration 1 (catalog + contract rule; hesitation joined with "or") |
| `results-after-v2.json` | Iteration 2 (hesitation → space null + listed) |
| `results-after.json` | Final (request delimited as data, injection rule) |
| `results-after-repeat.json` | Final, run again to check stability |

## Reproduce

```bash
cd apps/server
npm run eval:day11 -- <label>                # final prompt with the catalog from cases.json
npm run eval:day11 -- <label> --no-catalog   # same call without the catalog
```

- **Credentials:** the runner needs the git-ignored `apps/server/.env.day11`. It reads the token programmatically and never prints it.
- **Safety:** it creates no booking and touches no database.
- **Cost:** a full run costs about $0.09–$0.12.
- **Old configurations:** the baseline prompt and schema are in git history at commit `8bd9d16`; `--no-catalog` alone does not restore the old schema rule.
- **Scoring:** `apps/server/demo/day11/eval/score.ts`, with offline tests in `apps/server/test/day11-eval-score.test.ts`.

Results vary between runs (see Remaining risks in [`../DECISION.md`](../DECISION.md)).
