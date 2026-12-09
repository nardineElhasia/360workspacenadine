# 360 Assistant (development only)

360 Assistant is a conversational booking assistant for subscribers: a floating chat on every subscriber page. It replaces the Day 11 inline assistant on `/bookings`. The manual booking form is unchanged and still works without it.

**Status:** development preview. Production builds contain neither the chat UI nor its server route (see Security).

## What it does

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
- Other features: a branded avatar, a welcome message, data-driven suggestions, a typing indicator, a "new conversation" action and auto-scroll.
- Layout: an expandable panel on desktop, full screen on phones, RTL and LTR, light and dark.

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
```

- **The model only understands language.** Its output is a full `BookingDraft` and an intent (`book`, `change`, `alternatives`, `confirm`, `cancel`, `help` or `unrelated`). The Day 11 Zod contract validates the draft unchanged.
- **The model never sees** prices, balances, charges or availability, and it cannot book. An intent of `confirm` only reminds the member to press the button.
- **Each turn** sends the booking known so far (`current`), the last 8 messages and the new message, each between delimiters. The server returns the whole updated draft.
- **The space catalogue comes from the database** (active space types), never from the client.
- **The conversation engine** (`conversation.ts`) derives the next question from the state and the real availability of the chosen day. It reuses the booking form's rules (`booking-rules.ts`), which were moved there unchanged; the server repeats every one of them.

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
| Locked-down agent | No tools, empty temporary working directory, minimal environment, no MCP servers, no session persistence |
| Prompt injection | Member text is data between `<current>`, `<history>` and `<sentence>`; delimiter tags are stripped from member text; tested in unit tests and in the live eval (c9) |
| Output guard | `AssistantTurn` Zod schema, including the BookingDraft rules; anything else returns 422 |
| Input limits | Message ≤ 500 characters, history ≤ 8 entries, strict schema (unknown fields return 400) |
| Rate limiting | One turn at a time per member (409); 30 turns per 10 minutes per member (429), on top of the API's global limit |
| Booking | Existing `POST /bookings`, with its permissions, locks, capacity and overlap constraints, credit trigger and validations |

## Tests and evaluation (2026-12-09 and 2026-12-10)

| Suite | Result |
|---|---|
| Day 11 10-case evaluation (live SDK, regression) | **10/10**, 0 errors (`docs/day-11/eval/results-regression-assistant.json`) |
| Multi-turn evaluation (live SDK), 10 conversations / 15 turns | **15/15** (`eval/results-baseline.json`) |
| Server route tests (`test/day11-assistant.test.ts`) | 15/15: access, delimiting, injection stripping, Zod 422, input 400, redaction, 503, rate limit |
| Web engine unit tests (`components/assistant/conversation.test.ts`) | 17/17: multi-turn state, corrections, intents, availability-driven steps |
| Browser end-to-end tests (`test/e2e/assistant.e2e.ts`) | 4/4 (details below) |

The browser tests cover four cases:

- A correction followed by a booking in the database with −120 credit.
- An Arabic RTL full-screen phone flow finished with pickers after a single AI call.
- A friendly timeout error.
- The assistant is not offered to staff.

**Multi-turn evaluation.** It covers time and date corrections, keeping the booking length, switching to a full-day space, Libyan follow-ups, confirm, alternatives, an injection attempt and cancel.

- Each turn is scored on its own: it receives the *expected* state of the previous turn.
- A turn passes only if every field, the missing-fields list and the intent are all correct.
- Run it with `npm run eval:assistant -w server -- <label>`.

## Limitations

- The evaluation is small (15 turns); it shows the behaviour works but does not prove it across the board.
- Conversations are not stored; a reload starts over.
- The turn budget is kept in memory, per server process.
- A "today" request after opening hours have started is refused by the existing self-service rule, and the assistant offers other times or days.
- Development only. Before production it needs its own review: costs, a server-side model key, persistent rate limiting and monitoring.

## Files

- Server: `apps/server/demo/day11/assistant.ts`, `http.ts` (route), `booking-draft.ts` (shared `runStructured`), `eval/multi-turn.ts`
- Web: `apps/web/src/components/assistant/` (`assistant.tsx`, `step-view.tsx`, `conversation.ts`, `booking-logic.ts`, `text.ts`), `app/(app)/bookings/booking-rules.ts`
- Tests: `apps/server/test/day11-assistant.test.ts`, `apps/server/test/e2e/assistant.e2e.ts`, `apps/web/src/components/assistant/conversation.test.ts`
- Data: `docs/360-assistant/eval/conversations.json`
