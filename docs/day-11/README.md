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
# The person checks the length themselves (108 for a well-formed token). The assistant never
# sources, prints or inspects .env.day11; the demo loads it only through `node --env-file-if-exists`.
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

**Cause:** `.env.day11` held `CLAUDE_CODE_OAUTH_TOKEN=%s <token>`. The `printf` format text was saved with the token, so the value sent was 111 characters (`%s`, a space, then the 108-character token). The setup command above now uses `print -r --`.

**Incident:** while diagnosing, a shell `source` of the malformed file made zsh echo the token value in an error message in the assistant's session output. **The token must be treated as exposed and replaced.** It was never written to any repository file or commit (checked: 0 files, 0 commits with a full-length token). The live success and `--invalid` demos were rerun with a new token (below).

**Redaction (added after the incident):** `redact()` masks `sk-ant-…` values, `CLAUDE_CODE_OAUTH_TOKEN=` / `ANTHROPIC_API_KEY=` / `ANTHROPIC_AUTH_TOKEN=` assignments and `Bearer …` values. Every `DemoError` message passes through it, including SDK and CLI error text, and the CLI prints unexpected errors only in redacted form. An offline test covers it. Credentials are loaded only through `node --env-file-if-exists=.env.day11` in the npm script; the file is never sourced, printed or inspected.

### Final live runs (third token, 108 characters as confirmed by the owner), 2026-12-09

**Run 1, successful booking sentence (actual):**

```
$ npm run demo:day11
Sentence : Book me a meeting room tomorrow from 2pm to 4pm for a team workshop.
Today    : 2026-12-09 (Africa/Tripoli)
Timeout  : 60000 ms
Schema   : BookingDraft

✅ Valid BookingDraft (5156 ms, ~$0.0212):
{
  "date": "2026-12-10",
  "endsAt": "2026-12-10T16:00:00+02:00",
  "missingFields": [],
  "spaceHint": "meeting room",
  "startsAt": "2026-12-10T14:00:00+02:00"
}

(Draft only: no booking was created.)
real 5.48
exit=0
```

Verified: "tomorrow" was resolved against today (2026-12-09) to 2026-12-10; 2pm–4pm became 14:00–16:00 at the +02:00 offset; the space hint is taken from the sentence; nothing is missing, so `missingFields` is `[]`. The output passed the Zod `BookingDraft` check (strict object, `missingFields` consistent, end after start).

**Run 2, schema validation failure (actual):** the model is given the deliberately loose schema (free-text fields), and the strict Zod guard rejects its answer:

```
$ npm run demo:day11 -- --invalid
Schema   : LOOSE (failure demo)

❌ validation: Structured output failed BookingDraft validation:
✖ date must be YYYY-MM-DD
  → at date
✖ Invalid ISO datetime
  → at endsAt
✖ Invalid ISO datetime
  → at startsAt
real 6.41
exit=2
```

### Day 11 acceptance summary

| Requirement | Evidence | Result |
|---|---|---|
| SDK installed, Zod reused | `@anthropic-ai/claude-agent-sdk@0.3.337` (dev dependency), `zod@^4.6.7` | ✅ |
| Authentication via `claude setup-token`, credentials in an ignored file | `.env.day11` ignored (`.env*` / `.env.*`); 0 files and 0 commits contain a full token | ✅ |
| BookingDraft schema with nullable fields and `missingFields` | Schema plus offline tests | ✅ |
| Tools and filesystem disabled | `tools: []`, `settingSources: []`, no MCP, empty temporary `cwd`, `persistSession: false`, minimal `env` (asserted in tests) | ✅ |
| Successful sentence | Live run 1, exit 0 | ✅ |
| Schema validation failure shown | Live run 2, exit 2 | ✅ |
| Execution without a token | Exit 3, SDK never started | ✅ |
| 1-second timeout with cancellation | Exit 4, `Cancelled after 1000 ms` | ✅ |
| SDK errors handled | Live: invalid JSON Schema and 401 responses both reported as `sdk_error`; offline: spawn failure, `error_max_turns`, no output | ✅ |
| Isolated from the production booking flow | Demo imports only the SDK, Zod and Node built-ins; 0 imports from `src/`; 0 references in the production bundle; no database access | ✅ |

**Automated tests (2026-12-09):** Day 11 offline suite 9/9; server package 198/198 (189 + 9). The DB package passed 64/64 when run on its own. In the combined `npm test` run, PostgreSQL raised `out of shared memory` (`max_locks_per_transaction`) while the DB and server suites ran migrations in parallel on this machine. One separate DB run also had 1 transient failure that was not captured; the next run passed 64/64. Lint is clean and TypeScript passes 5/5. The same validation path is proven offline (words instead of ISO values: `date`, `startsAt` and `endsAt` rejected with readable messages).

## AI Booking Playground (development only)

A small staff page that runs the same Day 11 extraction from the browser. It reuses the `BookingDraft` schema, `extractBookingDraft()`, all four guards (schema/Zod, missing token, SDK errors, timeout) and `redact()`; nothing was copied or rewritten.

- **URL (dev):** http://localhost:3001/dev/ai-booking (sign in as an admin or receptionist; the sidebar shows "AI Booking Playground" under Reception, in development only).
- **API (dev):** `POST http://localhost:3000/api/v1/dev/ai/booking-draft` with `{ sentence, timeoutMs?: 1000..60000, schema?: "strict" | "loose" }`.

| File | Purpose |
|---|---|
| `apps/server/demo/day11/http.ts` | Dev route: production 404 guard, `loadSession`, `requirePermission({ booking: ["create-any"] })`, body validation, one run per user (409), error mapping |
| `apps/server/src/app.ts` | Optional `devRoutes` mounted at `/api/v1/dev` with an extra 30/min rate limit |
| `apps/server/src/index.ts` | `loadDevRoutes()`: skipped in production; the import path is built at runtime so the bundler cannot follow it |
| `apps/web/src/app/(app)/dev/ai-booking/page.dev.tsx` | Page; `.dev.tsx` is a page extension in development only (`next.config.ts`) |
| `apps/web/src/app/(app)/dev/ai-booking/playground.tsx`, `text.ts` | UI with the existing components; Arabic/English, RTL, light/dark |
| `apps/server/test/day11-playground.test.ts` | 10 route tests (real sessions, real guards, fake SDK) |
| `apps/server/test/lab/day11-playground-live.ts` | Live run through the route on the throwaway `workspace360_day11_test` DB |

**What the page shows:** the sentence box with three examples, timeout (60 s / 10 s / 1 s) and schema (BookingDraft / loose failure demo); a loading state; the readable draft (date, start, end, space, "not provided" for nulls); missing-field badges; the structured JSON; time taken and estimated cost; and errors with a friendly message, the redacted server message and the field-level validation issues.

**Security:** the token stays on the server. The route reads `CLAUDE_CODE_OAUTH_TOKEN` from the git-ignored `.env.day11` into a private object per request; it is never placed in `process.env`, logged or returned. Every error message goes through `redact()`. Only staff (`booking: create-any`: admin, receptionist) may call it; subscribers get 403 and anonymous requests 401. It creates no booking and writes nothing to the database.

**Error mapping:** validation 422 `AI_VALIDATION` (with issues) · missing token 503 `AI_NOT_CONFIGURED` · SDK error 502 `AI_SDK_ERROR` · no structured output 502 `AI_NO_OUTPUT` · timeout 504 `AI_TIMEOUT` · bad input 400 · second run in flight 409.

**Excluded from production (verified 2026-12-09):**
- Server: `npm run build`, then `grep -rlE 'claude-agent-sdk|BookingDraft|createDay11' apps/server/dist` → 0 files. (A first attempt with a constant import path *was* bundled by tsdown; the path is now built at runtime.) The route also answers 404 if `NODE_ENV=production` (tested).
- Web: the production route list has no `/dev/ai-booking`; no client chunk contains the playground code; `next start` serves the Next.js "not found" page there. Its HTTP status is 200 because the `(app)` layout has already started streaming; the playground itself is not in the build. Only the nav label string remains in the shared messages.

**Results (2026-12-09, actual):**

Route tests: `npx vitest run test/day11-playground.test.ts` → 10/10 (401 anonymous, 403 subscriber, 404 production, 200 draft with 0 bookings written, missing fields, 400 bad input, 422 with field issues, 504 timeout, 503 no token, token redacted from SDK errors).

Live through the route with the real SDK (`npx tsx test/lab/day11-playground-live.ts`, receptionist session):

| Request | Status | Result |
|---|---|---|
| "Book me the meeting room tomorrow from 2pm to 4pm" | 200 | `2026-12-10`, 14:00–16:00 +02:00, meeting room, `missingFields: []`; 4385 ms, ~$0.0094 |
| "I need a desk sometime next week" | 200 | date/start/end `null`, `missingFields: [date, startsAt, endsAt]`, desk; 3416 ms |
| loose schema, "next Tuesday 2-4pm" | 422 | `AI_VALIDATION`: `date must be YYYY-MM-DD`, `endsAt`/`startsAt` invalid ISO datetime |
| 1 s timeout | 504 | `AI_TIMEOUT`, "Cancelled after 1000 ms (timeout)"; the response returned after 3007 ms while the SDK process shut down |

Bookings before 0, after 0. Server suite 208/208; lint clean; web and server types pass; `npm run build` passes.

## AI Booking Assistant on `/bookings` (members, development only)

Approved subscribers (and staff) can describe a booking in Arabic or English above the existing **New booking** form. The server turns the sentence into a validated `BookingDraft` with the real Claude Agent SDK, and the page **fills the existing form** with it: space type, date, and for slot types the start slot and length in each space that can offer them. The member can change any field, then uses the normal **Review booking** / **Book this day** button and the existing **Confirm booking** dialog. Nothing is booked before that confirmation, and the normal booking API applies every rule as before (window, opening hours, capacity, credits, overlap, permissions).

- **URL (dev):** http://localhost:3001/bookings → "AI Booking Assistant" (Demo Member: `member@360space.test`).
- **API (dev):** `POST /api/v1/dev/ai/booking-assistant` `{ sentence }` (strict body: no schema or timeout controls; fixed 60 s timeout). Guard: `requirePermission({ booking: ["create-own"] })`, so the user must be signed in, approved and not banned. Returns `{ draft, durationMs, today }` only (no raw output or cost). One run per user (409), plus the 30/min `/api/v1/dev` limit. Production: not mounted, and 404 if it were.
- **Space matching:** the system prompt now asks for `spaceHint` in English. The page matches it against the space types' English and Arabic names and codes; if nothing matches, it says so and the member picks the type.
- **Missing information:** fields the draft could not fill are listed as "Complete in the form" badges; daily types do not need times. If the suggested time is not offered that day, the slot picker says so.
- **Files:** `apps/server/demo/day11/http.ts` (new route, shared runner), `apps/web/src/app/(app)/bookings/ai-assistant.tsx` + `ai-assistant-text.ts`, small additions in `new-booking.tsx` (dev-only dynamic import, form prefill, slot seeding) and `text.ts`.
- **Production exclusion (verified 2026-12-09):** `new-booking.tsx` loads the assistant with `next/dynamic` inside a branch that is `null` when `NODE_ENV === "production"`. `grep -rlE 'booking-assistant|ai-assistant-generate|AI Booking Assistant|مساعد الحجز' apps/web/.next/{static,server}` → 0 files (an earlier static import still shipped the text dictionary; fixed). Server `dist/`: 0 files with SDK or demo code.

**Results (2026-12-09, actual):**
- Route tests `test/day11-playground.test.ts`: 16/16 (6 new: 401 anonymous, 200 approved subscriber with only `draft/durationMs/today` and no booking written, 400 for playground fields, 403 not-approved subscriber, playground still 403 for subscribers, 404 in production). Server suite 214/214. Lint clean; web and server types pass; `npm run build` passes.
- Chrome, real dev app, real SDK, Demo Member (headless puppeteer, run twice):

| Locale / theme | Sentence | Form after the draft | Time |
|---|---|---|---|
| English, light, LTR | "Book me a meeting room tomorrow from 2pm to 4pm" | Meeting room, 2026-12-10, 14:00 slot and 2 h selected in each room | 3.8 s / 4.3 s |
| Arabic, dark, RTL | "احجز لي غرفة اجتماعات غدًا من الساعة 10 صباحًا إلى 12 ظهرًا" | غرفة اجتماعات, 2026-12-10, 10:00 slot and 2 h selected | 3.6 s / 3.2 s |

In both runs **Review booking** opened the existing confirmation dialog ("Meeting room A · 10 Dec 2026, 14:00 – 16:00", overtime terms, **Confirm booking**). The test closed it without confirming. The Demo Member's bookings were 7 before and 7 after.

## Trainer exercise: evaluation and decision note

Ten booking drafts were scored with the real SDK before and after a prompt/schema fix: **7/10 (3 errors) → 10/10 (0 errors)**, confirmed by a repeat run. Dataset, actual results, method and the decision: [`DECISION.md`](DECISION.md) and [`eval/`](eval/). Runner: `npm run eval:day11 -w server -- <label>`.
