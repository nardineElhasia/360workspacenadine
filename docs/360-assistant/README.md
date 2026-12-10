# 360 Assistant (development only)

360 Assistant is a conversational workspace assistant for subscribers. It answers questions about the center and the member's own account, and it books spaces. It appears as a floating chat on every subscriber page. It replaces the Day 11 inline assistant on `/bookings`. The manual booking form is unchanged and still works without it.

**Status:** development preview. Production builds contain neither the chat UI nor its server route (see Security).

## What it does

**Answers questions** from live data, through read-only tools (see Tools), in Arabic, English and Libyan Arabic:

- subscription plans, real prices, credits and internet speed, comparisons and personal recommendations;
- space types, how they are booked and what they use, and free times on a given day;
- opening hours, closed dates, cancellation and booking policies, overtime terms, the unpaid-charges policy;
- payment methods (cash, card terminal, bank transfer, at reception). Bank account details are not configured in the system, so the assistant says so and refers the member to reception;
- the member's own subscription, remaining credits, outstanding charges and upcoming bookings.

Answers come with interactive cards (plans with a "Recommended" badge, space types, my subscription and balance, my bookings, payment methods). The model only chooses the card and the ids; every value on a card is fetched from the existing APIs with the member's session.

It tells questions apart from booking requests: a question leaves the booking in progress untouched, and the booking pickers appear only once the member is actually booking. A mixed message ("how much is Pro? and book me a shared seat tomorrow") gets an answer and a booking draft.

**Books spaces:**

- Understands Arabic, English and Libyan Arabic over several turns, and keeps the details already given.
- Applies corrections, for example "make it 11 instead", "لا، خليها يوم الأحد" or "Actually I just need a shared seat".
- Asks for missing details with in-chat controls and makes no extra AI call for them:
  - space-type cards;
  - date chips and a date picker;
  - start and end time chips, built from real availability;
  - cards for the spaces that are free.
- When a requested time is taken, says so and offers the free times. When a day is full, offers the nearest days that still have space.
- Shows a booking summary before anything is booked:
  - space, day and time;
  - credit used and the live balance, with a warning when the balance is too low;
  - unpaid charges, and whether new bookings are paused;
  - overtime terms and the cancellation deadline;
  - how payment works.
- Books only when the member presses **Confirm booking**, through the existing `POST /bookings`.
- Other features: a branded avatar, a typing indicator, a "new conversation" action and auto-scroll (an answer with cards scrolls to its start).
- Layout: an expandable panel on desktop, full screen on phones, RTL and LTR, light and dark.

## Experience (redesign, 2026-12-10)

- **Launcher:** brand-red button with a short entrance animation. The page keeps room at the bottom so it never covers content. It turns into "minimize" while the chat is open.
- **Welcome:** a personal greeting ("Hi Demo") and four start cards: Book a space, Prices and plans, Compare plans, Free today. "Book a space" and "Free today" open the pickers directly with no AI request. More example questions sit below.
- **Messages:** member messages in a soft brand tint and assistant messages in neutral grey (red stays the accent: launcher, actions, highlights). Consecutive assistant messages share one avatar.
- **Input:** one rounded field with the send button inside; Enter sends, Shift+Enter adds a line, nothing is sent while composing (IME) or while a reply is pending.
- **Keeping the conversation:** minimizing only hides the panel. The conversation and any booking in progress are kept in this browser tab per signed-in user (`chat-store.ts`, sessionStorage), so they survive page changes and reloads. "New conversation" clears them; another account in the same tab never sees them.
- **Plans:** a two-column comparison, with the recommended plan first and marked "Recommended". When a card is attached, the model keeps the text to two or three sentences.
- **Times:** start and end slots grouped into Morning, Afternoon and Evening.
- **Summary:** space and date/time as the heading, then credit, charges, payment and overtime, then a full-width Confirm. When the balance cannot cover the booking, a highlighted warning appears and Edit becomes the main action (the server still decides; nothing is blocked in the browser).


## Architecture

```
Browser (member session)                          Server (dev only)
───────────────────────────────────────           ─────────────────────────────────────
components/assistant/assistant.tsx  ── text ──▶   POST /api/v1/dev/ai/assistant-turn
  conversation.ts (pure engine)                     zod: { message, current, history }
  step-view.tsx (pickers, summary)                  assistantTurn() → runStructured()
        │                                           locked-down Claude Agent SDK
        │  existing read-only APIs                  AssistantTurn = { draft: BookingDraft,
        ├─ GET /spaces/types                                          intent }
        ├─ GET /spaces/availability                 ◀── validated draft + intent
        ├─ GET /me/subscriptions, /me/charges
        ├─ GET /spaces/:id/overtime-terms
        └─ POST /bookings  (only after "Confirm booking")
                                                    in-process MCP server "workspace":
                                                    9 read-only tools bound to the member
                                                    → grounding guard → answer + cards
```

- **Turn output** (`AssistantTurn`, Zod): `answer` (text or null), `cards` (≤4), a full `BookingDraft` and an intent (`question`, `book`, `change`, `alternatives`, `confirm`, `cancel`, `help` or `unrelated`). The Day 11 Zod contract validates the draft unchanged.
- **The model reads facts only through tools** and cannot book, cancel or pay. An intent of `confirm` only reminds the member to press the button.
- **Each turn** sends the booking known so far (`current`), the last 8 messages and the new message, each between delimiters. The server returns the whole updated draft.
- **The space catalogue comes from the database** (active space types), never from the client.
- **The conversation engine** (`conversation.ts`) derives the next question from the state and the real availability of the chosen day. It reuses the booking form's rules (`booking-rules.ts`), which were moved there unchanged; the server repeats every one of them.

## Tools (read-only allow-list)

`assistant-tools.ts` defines exactly these tools; `allowedTools` names only them, built-in tools stay disabled (`tools: []`, `strictMcpConfig`):

| Tool | Reads (existing services) |
|---|---|
| `list_plans` | active plans: price, credits, internet, limits (`listPlans`) |
| `list_space_types` | active space types, spaces and capacity, credit use (guest tariffs excluded: members cannot see them) |
| `check_availability(date, spaceType)` | free spaces and start times (`spaceAvailability`) |
| `get_opening_hours` | business clock and closed dates (settings) |
| `get_center_policies` | cancellation, advance-booking, check-in and unpaid-charges rules |
| `get_overtime_terms(spaceType)` | overtime terms for this member (`quoteTerms`) |
| `get_payment_methods` | the `payment_method` enum; bank details: not configured |
| `get_my_account` | this member's subscriptions, credits, standing, open charges |
| `get_my_bookings` | this member's upcoming bookings |

- **Member scope by construction:** `dbWorkspaceData(deps, userId, today)` binds the signed-in member in a closure; no tool takes a user id, so the model cannot ask for anyone else's data. No tool returns credentials, emails or other members.
- **Failures** return `{ "error": "temporarily unavailable" }` to the model; internals never reach it.
- **Grounding guard** (`groundTurn`): every number in the answer must appear in this turn's tool results or in the member's own words, the validated draft, the history or today's date, or be the sum or difference of two such figures (a price difference, credit left after a booking). Counts up to 12 are free; Arabic-Indic digits are normalised. Otherwise the answer is withheld (`answerStatus: "unverified"`), never sent to the browser, and the member sees a plain notice with the verified cards. Card ids that no tool returned are dropped.

## Booking and payments: existing rules only

- A member booking uses credit equal to its length, in minutes, when its space type consumes credit. The summary works this out the same way the server charges it, and shows the live balance from `/me/subscriptions`.
- The existing API forbids payments on member bookings (`modules/bookings/routes.ts`): members pay through their subscription. So the summary says there is no payment at booking, and that charges are paid at reception by cash, card or bank transfer (the existing `/charges` wording).
- Cash and bank transfer apply to subscriptions and charges, not to member bookings. **No payment eligibility was changed.** A paid fallback for members without enough credit would be a new business rule and needs separate approval (see the earlier booking and payment audit).
- The assistant does not block anything the server would accept. Low credit and paused bookings appear as warnings, and the server's real decision is shown in the chat; for example, `INSUFFICIENT_CREDIT` appears as "الرصيد غير كافٍ".

## Security

| Guard | Where |
|---|---|
| Dev only: web | `app-shell.tsx` loads the chat through `next/dynamic` inside a `NODE_ENV !== "production"` branch; the production build contains no assistant JavaScript (checked by grep) |
| Dev only: server | Route loaded through a non-literal dynamic import (`src/index.ts`); it answers 404 in production even if mounted; `dist/` contains no SDK (checked by grep) |
| Authentication and permission | Better Auth session plus `booking:create-own`, so subscribers only; staff are refused |
| Credentials | `credentials.ts` reads `.env.day11` (git-ignored) programmatically; the value is never logged or returned; SDK errors go through `redact()` |
| Locked-down agent | No built-in tools; only the 9 read-only in-process tools above (allow-list, `strictMcpConfig`, ≤10 tool turns); empty temporary working directory, minimal environment, no session persistence |
| Grounding | Unsourced numbers withhold the answer; card ids filtered to tool results (see Tools) |
| Prompt injection | Member text is data between `<current>`, `<history>` and `<sentence>`; delimiter tags are stripped from member text; tested in unit tests and in the live eval (c9) |
| Output guard | `AssistantTurn` Zod schema, including the BookingDraft rules; anything else returns 422 |
| Input limits | Message ≤ 500 characters, history ≤ 8 entries, strict schema (unknown fields return 400) |
| Rate limiting | One turn at a time per member (409); 30 turns per 10 minutes per member (429), on top of the API's global limit |
| Booking | Existing `POST /bookings`, with its permissions, locks, capacity and overlap constraints, credit trigger and validations |

## Tests and evaluation (2026-12-10, workspace-assistant upgrade)

| Suite | Result |
|---|---|
| Day 11 10-case evaluation (live SDK, regression) | **10/10**, 0 errors, $0.125 (`docs/day-11/eval/results-assistant-tools.json`) |
| Multi-turn evaluation (live SDK, tools on fixture data), 22 conversations / 29 turns | **29/29**, $0.46 (`eval/results-tools-v2.json`); after the redesign prompt change (short answers with cards, card checks added) **28/29** (`eval/results-redesign.json`: q1 answered correctly with the plans card, but listed 2 of the 4 missing fields of the untouched empty draft) |
| Server route tests (`test/day11-assistant.test.ts`) | 16/16: access, delimiting, injection stripping, Zod 422, input 400, redaction, 503, rate limit, withheld unverified answer |
| Tool and grounding tests (`test/day11-assistant-tools.test.ts`) | 8/8: exact allow-list, no user-id argument, argument validation, grounding (Arabic digits, sums/differences, invented prices), card-id filtering |
| Web engine unit tests (`components/assistant/conversation.test.ts`) | 18/18 |
| Browser end-to-end tests (`test/e2e/assistant.e2e.ts`) | 6/6 (details below); full browser suite 48/48 |
| Production build | assistant JS absent from `.next/static` and `dist/` (grep) |

The first run of the extended evaluation (`results-tools-v1.json`, 19/29) found two things: the dataset expected the wrong missing-fields list for an empty draft (fixed in the dataset), and the guard withheld correct arithmetic (Advanced − Pro = 240 LYD; 135 − 120 = 15 minutes left). The guard now accepts a sum or difference of two sourced figures and the booking's length; percentages and ratios are still withheld.

The browser tests cover six cases:

- A correction followed by a booking in the database with −120 credit.
- A pricing question answered with a live plans card and no booking pickers.
- The "Book a space" card starts without an AI request, and the conversation survives minimize, page change and reload.
- An Arabic RTL full-screen phone flow finished with pickers after a single AI call.
- A friendly timeout error.
- The assistant is not offered to staff.

**Multi-turn evaluation.** Booking turns cover time and date corrections, keeping the booking length, switching to a full-day space, Libyan follow-ups, confirm, alternatives, an injection attempt and cancel. Question turns (`q1`–`q10`) cover prices (Libyan), a plan comparison, credit balance (Arabic), outstanding charges, opening hours, bank transfer (Libyan), cancellation policy (Arabic), a recommendation, my bookings and availability; `m1`–`m2` mix questions with booking. Tools read `eval/workspace-fixture.json`, test values that differ from the seed so a right answer can only come from the tools.

- Each turn is scored on its own: it receives the *expected* state of the previous turn.
- A turn passes only if every field, the missing-fields list and the intent are all correct; question turns must also call the expected tools, pass the grounding guard and contain the expected figures.
- Run it with `npm run eval:assistant -w server -- <label>`.

## Limitations

- The evaluation is small (29 turns); it shows the behaviour works but does not prove it across the board.
- The grounding guard checks numbers, not wording: a wrong statement without a number (for example a misread policy) is not caught; sums or differences of unrelated figures also pass.
- Each answer costs one Claude call with tool turns (about $0.01–0.03 in the evaluation).
- Conversations are kept only in the browser tab (sessionStorage); closing the tab ends them.
- The timeout state is covered by the scripted browser test, not reproduced against the live model.
- The turn budget is kept in memory, per server process.
- A "today" request after opening hours have started is refused by the existing self-service rule, and the assistant offers other times or days.
- Development only. Before production it needs its own review: costs, a server-side model key, persistent rate limiting and monitoring.

## Files

- Server: `apps/server/demo/day11/assistant.ts`, `assistant-tools.ts` (tools, guard), `workspace-data.ts` (member-scoped reads), `http.ts` (route), `booking-draft.ts` (shared `runStructured`), `eval/multi-turn.ts`
- Web: `apps/web/src/components/assistant/` (`assistant.tsx`, `answer-cards.tsx`, `chat-store.ts`, `step-view.tsx`, `conversation.ts`, `booking-logic.ts`, `text.ts`), `app/(app)/bookings/booking-rules.ts`
- Tests: `apps/server/test/day11-assistant.test.ts`, `apps/server/test/day11-assistant-tools.test.ts`, `apps/server/test/e2e/assistant.e2e.ts`, `apps/web/src/components/assistant/conversation.test.ts`
- Data: `docs/360-assistant/eval/conversations.json`, `eval/workspace-fixture.json`
