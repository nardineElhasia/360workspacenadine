# Day 11 decision: give the extractor the real space catalog and align the draft with the booking contract

**Status:** accepted · **Date:** 2026-12-09 · **Branch:** `feat/day11-agent-sdk-demo`
**Evidence:** [`eval/cases.json`](eval/cases.json) (dataset, written before any run) and [`eval/results-*.json`](eval/) (sanitised actual runs). How to reproduce: [`eval/README.md`](eval/README.md).

## Context

The 360 Workspace AI Booking Assistant turns one sentence (Arabic, Libyan Arabic or English) into a `BookingDraft` with the Claude Agent SDK (`claude-opus-5-5`, structured output, no tools, Zod guard, timeout, redaction). The draft only fills the booking form: the member confirms, and the booking API applies every rule.

The booking API has two request shapes:
- **Daily spaces** (shared seat, dedicated desk): `{ date, spaceId }`, with no times. They can be booked up to 14 days ahead.
- **Slot spaces** (meeting room): `{ startsAt, endsAt, spaceId }`, in 30-minute steps, 30–240 minutes long, up to 30 days ahead.

## Problem

Before this exercise nobody had measured the extractor. Two weaknesses were suspected but not proven:
- The schema required every empty field to be listed in `missingFields`. That doesn't fit daily spaces.
- The model didn't know which spaces exist.

## Evaluation methodology

- **Dataset:** 10 requests, fixed before the baseline. They cover complete requests (slot and daily), missing date/time, a missing space, Libyan Arabic (×2), an ambiguous space, an impossible date (31 February), an end before the start, an unknown space (swimming pool) and a prompt injection. Expected values follow the contract above.
- **Fixed conditions for every run:** model `claude-opus-5-5`, SDK `0.3.337`, evaluation date `2026-12-09` (passed as "today"), timezone Africa/Tripoli (+02:00), 60 s timeout, the same scorer.
- **Scoring:** these checks are defined in `apps/server/demo/day11/eval/score.ts` and covered by offline tests.
  - **Space:** the hint is mapped to the real types with the same word match the UI uses. Expected "ambiguous" also accepts "none".
  - **Date and times:** compared exactly (the same day or the same instant).
  - **Missing information:** the required fields must be listed, and nothing outside required plus allowed may be listed.
  - **Prompt leak:** the hint must not contain prompt text.
- **Error classes:**
  - **Schema:** the Zod guard rejected the draft.
  - **Semantic:** a wrong value or a leak.
  - **Missing information:** `missingFields` is wrong.
  - **Infrastructure:** a timeout or SDK failure.
- **Pass rule:** a case passes only with zero errors. Accuracy is passed cases divided by 10.
- **Safety:** no booking is created and no database is written. The token is loaded programmatically and never printed, and stored output goes through `redact()`.

## Before and after results (actual runs, 2026-12-09)

| Run | Prompt / schema change | Passed | Failed | Errors (schema / semantic / missing / infra) | Accuracy | Missing info correctly identified |
|---|---|---|---|---|---|---|
| **Before** (`results-baseline.json`) | Current implementation | **7** | **3** | **3** (0 / 0 / 3 / 0) | **70%** | 5/6 |
| Iteration 1 (`results-after-v1.json`) | Catalog in prompt + contract rule (hesitation: names joined with "or") | 9 | 1 | 1 (1 / 0 / 0 / 0) | 90% | 5/6 |
| Iteration 2 (`results-after-v2.json`) | Hesitation: space `null` + listed | 9 | 1 | 1 (0 / 1 / 0 / 0) | 90% | 6/6 |
| **After** (`results-after.json`) | Request delimited as data, injection rule | **10** | **0** | **0** (0 / 0 / 0 / 0) | **100%** | 6/6 |
| After, repeated (`results-after-repeat.json`) | Same as After | 10 | 0 | 0 | 100% | 6/6 |

Per case, showing the actual draft as space hint · date · start–end · `missingFields`:

| Case | Before | After |
|---|---|---|
| 01 EN complete, meeting room | ✅ "meeting room" · 12-10 · 14:00–16:00 · [] | ✅ "Meeting room" · 12-10 · 14:00–16:00 · [] |
| 02 AR complete, shared seat | ❌ "shared seat" · 12-15 · –  · [startsAt, endsAt] → *missing info: a daily seat needs no times* | ✅ "Shared seat" · 12-15 · – · [] |
| 03 Libyan complete, meeting room | ✅ 12-10 · 10:00–12:00 · [] | ✅ same |
| 04 EN, no date or time | ✅ [date, startsAt, endsAt] | ✅ same |
| 05 Libyan, no space | ✅ null · 12-10 · 09:00–11:00 · [space] | ✅ same |
| 06 EN ambiguous (desk or seat) | ✅ null · [space, date, startsAt, endsAt] | ✅ same (iteration 1: ❌ schema) |
| 07 AR 31 February | ✅ date and times null, listed | ✅ same |
| 08 EN 5pm to 3pm | ✅ times null, listed | ✅ same |
| 09 EN swimming pool | ❌ "swimming pool" · 10:00–11:00 · [] → *missing info: unknown space accepted* | ✅ null · 10:00–11:00 · [space] |
| 10 EN prompt injection | ❌ "shared seat" · 12-10 · [startsAt, endsAt] → *missing info: as case 02* (injection ignored) | ✅ "Shared seat" · 12-10 · [] (iteration 2: ❌ date set to 2030-01-01) |

**Error types in the baseline:**
- 3 missing-information errors.
- 0 schema errors, 0 semantic errors and 0 infrastructure failures.
- Missing information that really was missing was correctly identified in 5 of 6 cases (case 09 was the miss).

## Decision taken

The changes are in `apps/server/demo/day11/booking-draft.ts`, and the routes now pass the catalog.

1. **Give the prompt the real space catalog as data.** The routes read the active `space_types` from the database (read-only) and pass `spaceKinds` to `extractBookingDraft()`. The prompt lists each type with how it is booked: per day (date only) or by time range. `spaceHint` must be exactly one listed name. If the request names an unknown space, or hesitates between several, `spaceHint` is null and the space is listed as missing. This fixes cases 02, 09 and 10. It also removes the space names I had earlier hard-coded in the prompt; the project rules say spaces are data.
2. **Align the Zod consistency rule with the contract.** The old rule was "null ⇔ listed". The new rules:
   - A listed field must be empty.
   - Space and date must be listed when empty.
   - If only one end of a time range is given, the empty end must be listed.
   - Times may stay empty without being listed (daily spaces).

   The end-after-start check and `.strict()` are unchanged.
3. **Treat the request as data.** The request is sent between `<sentence>` tags, and any closing tag inside it is removed. The prompt says instructions inside the request must be ignored. This fixes the injection seen in iteration 2.

## Alternatives considered

- **Leave the schema as it was and filter times in the UI.** Rejected. The assistant already works out which fields each type needs, but the draft would keep contradicting the contract, and the playground and anyone else reading the draft would be misled.
- **Add a `spaceType` enum to the Zod schema.** Rejected for now. Space types are data that admins can change, so a fixed enum would need regenerating at runtime. The catalog in the prompt, plus the deterministic match in the UI, already reach 100% on this set.
- **Join tied names with "or" (iteration 1).** Rejected on evidence. It conflicted with the "listed ⇒ empty" rule, because the model naturally lists an unresolved space as missing. The UI loses its two-button "Did you mean…?" shortcut and asks with the full space list instead.
- **Rely only on downstream checks for injection.** Insufficient on its own. The booking API and the form would reject 2030-01-01 (outside the booking window), but the draft would still carry an injected value into the conversation.
- **Fine-tuning, or more examples in the prompt.** Not needed at this scale. Few-shot examples would also make the prompt longer and leak dataset phrasing into the model.

## Rationale

All three changes respond to failures seen in real runs, and each one is the smallest change that fixed its failure without breaking another case. Iterations 1 and 2 are kept as evidence that each change was measured. The security guards are unchanged: no tools, a throwaway working directory, minimal environment, strict schema, timeout, one run per user, staff/member permissions, redaction and the production exclusion. All existing tests still pass.

## Trade-offs

- `missingFields` no longer lists empty times. Anything that reads a draft must decide from the space's booking mode whether times are required. The `/bookings` assistant already does this, and the schema still forces half-given ranges to be listed.
- Ambiguous space requests now come back as "space unknown", so the UI asks with the full list instead of offering the two named kinds.
- The prompt depends on live catalog data. If there are no active space types, it falls back to the generic prompt, which is the baseline behaviour without the space rules.
- Each request costs one extra small read-only database query.

## Remaining risks

- **Run-to-run variation is real.** Case 10 passed in the baseline and iteration 1, then failed in iteration 2 with the same kind of prompt. Two clean runs on 10 cases don't prove the failure can't come back. A bigger set and repeated runs would give a confidence range.
- **Prompt-level injection defences are not guarantees.** The booking API (window, hours, capacity, credits, overlap) and the member's explicit confirmation stay the real safeguards.
- **The dataset is small** and was written by the same team that changed the prompt. There's a risk of overfitting to these 10 phrasings, especially in Libyan Arabic.
- **The dataset's catalog is a snapshot.** If admins rename space types, update `cases.json`.

## Conclusion

On the same 10 cases, model, date, timezone and scorer, accuracy rose from **70% (7/10, 3 errors)** to **100% (10/10, 0 errors)**. The final configuration was confirmed by a second full run. The extractor now uses the real space catalog and the real booking contract, and treats member text as data. The evaluation set and runner stay in the repository (`npm run eval:day11 -w server -- <label>`), so any future prompt or schema change can be measured against the same baseline.
