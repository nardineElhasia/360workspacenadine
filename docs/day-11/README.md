# Day 11: Claude Agent SDK structured output (live demo)

The demo turns one natural-language sentence into a **BookingDraft** using the Claude Agent SDK's structured output. It is **isolated**: it lives in `apps/server/demo/day11/`, is never imported by `src/`, and is not in the production bundle (checked: 0 references in `dist/`). It creates no booking and does not touch the database or the booking API.

## Files

| File | Purpose |
|---|---|
| `apps/server/demo/day11/booking-draft.ts` | `BookingDraft` Zod schema, locked-down SDK options, guards, `extractBookingDraft()` |
| `apps/server/demo/day11/run.ts` | CLI (`npm run demo:day11`) |
| `apps/server/test/day11-booking-draft.test.ts` | 8 offline tests with a fake SDK `query` (no token, no network) |
| `apps/server/.env.day11` | **Git-ignored**; holds `CLAUDE_CODE_OAUTH_TOKEN` (never committed) |

`@anthropic-ai/claude-agent-sdk@0.3.337` is a dev dependency of `apps/server`. Zod is the existing `zod@^4.6.7`.

## BookingDraft schema

It is based on the booking contract in `apps/server/src/modules/bookings/routes.ts`: `spaceId`, `date` (YYYY-MM-DD, daily spaces), and `startsAt`/`endsAt` (ISO 8601 with offset).

| Field | Type | Note |
|---|---|---|
| `spaceHint` | string (1–120) \| null | A sentence names a space, it never contains its UUID |
| `date` | `YYYY-MM-DD` \| null | |
| `startsAt` / `endsAt` | ISO 8601 with offset \| null | `endsAt` must be after `startsAt` |
| `missingFields` | array of `space`, `date`, `startsAt`, `endsAt` | Must list **exactly** the null fields |

The object is strict (no extra keys). The same Zod schema is converted with `z.toJSONSchema` and sent as `outputFormat: { type: "json_schema", schema }`.

## Locked-down agent

`tools: []` (no Bash, Read, Write, Edit, web or subagents), `settingSources: []` (no CLAUDE.md or settings files), `mcpServers: {}` + `strictMcpConfig`, `persistSession: false`, `maxTurns: 3`, `cwd` = a new empty temporary folder. `env` **replaces** the inherited environment with only `PATH`, `HOME`, the client tag and the token. Model: `claude-opus-5-5`. The offline tests assert all of these options.

## Guards

1. **Credentials:** without `CLAUDE_CODE_OAUTH_TOKEN` the run stops before the SDK starts (exit 3).
2. **SDK errors:** spawn or run failures and non-success results (`error_max_turns` and others) become `sdk_error` (exit 1); a missing structured output becomes `no_structured_output`.
3. **Zod validation:** the output is data until `BookingDraft.safeParse` accepts it. Errors are shown with `z.prettifyError` (exit 2).
4. **Timeout:** `--timeout-ms` (or `DAY11_TIMEOUT_MS`, default 60 s) triggers `AbortController.abort()` and the run is reported as `timeout` (exit 4).

## Authentication (`claude setup-token`)

The person runs this in their own terminal; the token is never pasted into chat or committed:

```bash
claude setup-token                       # browser sign-in; prints a long-lived token
cd ~/Documents/360workspacenadine-/apps/server
read -rs "TOKEN?Paste token: "; echo
print -r -- "CLAUDE_CODE_OAUTH_TOKEN=$TOKEN" > .env.day11; chmod 600 .env.day11; unset TOKEN
# check (prints only length and prefix): expect "108 true"
node --env-file=.env.day11 -e 'const t=process.env.CLAUDE_CODE_OAUTH_TOKEN||"";console.log(t.length,t.startsWith("sk-ant-oat01-"))'
```

`npm run demo:day11` loads it with `node --env-file-if-exists=.env.day11`. `.env.day11` is ignored (`apps/server/.gitignore: .env*`, root `.gitignore: .env.*`).

## Commands

```bash
cd apps/server
npm run demo:day11                                    # success sentence
npm run demo:day11 -- --invalid                       # schema validation failure (loose schema → Zod rejects)
env -u CLAUDE_CODE_OAUTH_TOKEN npm run demo:day11     # (with no .env.day11) missing token
npm run demo:day11 -- --timeout-ms 1000               # 1-second timeout
npx vitest run test/day11-booking-draft.test.ts       # 8 offline tests
```

## Results

### Without a token (actual)

```
.env.day11 not found. Continuing without it.
Sentence : Book me a meeting room tomorrow from 2pm to 4pm for a team workshop.
Today    : 2026-12-09 (Africa/Tripoli)
Timeout  : 60000 ms
Schema   : BookingDraft

❌ missing_credentials: CLAUDE_CODE_OAUTH_TOKEN is not set. Run `claude setup-token` and put the token in apps/server/.env.day11 (git-ignored).
exit=3
```

### Offline tests (actual): 8/8 passed

Success with the locked-down options asserted; nullable fields with `missingFields`; schema failure (words instead of ISO values, so `date`, `startsAt` and `endsAt` issues); `missingFields` consistency, end after start, no extra keys; missing or blank token refused before the SDK starts; SDK errors wrapped (`spawn failed`, `error_max_turns`, no output); timeout cancels through the `AbortController` (300 ms); the JSON Schema is strict with every field required.

### Live runs with a token (2026-12-09)

`.env.day11` is present and git-ignored. Its value was never printed; only its shape was checked: `sk-ant-oat01-` prefix, valid characters, no whitespace or quotes, one line, **79 characters**.

**Run 1, success sentence, first attempt (actual), a real defect found:**

```
❌ sdk_error: Claude Agent SDK error: Claude Code process exited with code 1. stderr: Error: --json-schema is not a valid JSON Schema: no schema with key or ref "https://json-schema.org/draft/2020-12/schema"
exit=1
```

**Fix:** `z.toJSONSchema` adds a draft 2020-12 `$schema` URI that the Claude Code CLI's validator does not know. Both schemas are now sent without `$schema` (`toSdkSchema()`), and an offline test asserts it.

**Run 1, after the fix (actual), authentication refused:**

```
❌ sdk_error: Claude Agent SDK error: Claude Code returned an error result: Failed to authenticate. API Error: 401 OAuth access token is invalid.
exit=1
```

The schema is now accepted, and the SDK error guard reports the API refusal cleanly. The configured token is rejected by the API: at 79 characters it is most likely truncated (the `claude setup-token` output wraps across terminal lines) or it has been revoked. **Pending:** a new token from `claude setup-token`, then rerun the success demo and the `--invalid` failure demo.

**Run 3, 1-second timeout (actual):**

```
$ npm run demo:day11 -- --timeout-ms 1000
Sentence : Book me a meeting room tomorrow from 2pm to 4pm for a team workshop.
Today    : 2026-12-09 (Africa/Tripoli)
Timeout  : 1000 ms
Schema   : BookingDraft

❌ timeout: Cancelled after 1000 ms (timeout)
real 3.31     (includes Node/tsx start-up)
exit=4
```

**Second token, runs 1 and 2 (actual), 2026-12-09:**

```
=== 1) success
❌ sdk_error: Claude Agent SDK error: Claude Code returned an error result: Failed to authenticate. API Error: 401 Invalid bearer token
exit=1
=== 2) schema failure (Schema: LOOSE)
❌ sdk_error: Claude Agent SDK error: Claude Code returned an error result: Failed to authenticate. API Error: 401 Invalid bearer token
exit=1
```

**Cause:** `.env.day11` held `CLAUDE_CODE_OAUTH_TOKEN=%s <token>`. The `printf` format text was saved with the token, so the value sent was 111 characters (`%s`, a space, then the 108-character token). The setup command above now uses `print -r --` and a length check that prints `108 true` for a well-formed file.

**Incident:** while diagnosing, a shell `source` of the malformed file made zsh echo the token value in an error message in the assistant's session output. **The token must be treated as exposed and replaced.** It was never written to any repository file or commit (checked: 0 files, 0 commits with a full-length token). The live success and `--invalid` demos will be rerun with a new token.

**Run 2, `--invalid` schema failure:** pending a valid token. The same validation path is proven offline (words instead of ISO values: `date`, `startsAt` and `endsAt` rejected with readable messages).
