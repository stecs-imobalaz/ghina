# Plan: Ghina's chat backend

Status: phase 1 (flow engine + onboarding) built; later phases not started. Last updated 2026-12-11,
revised after reviewing the Figma screens (sections 01–08).

## 1. What the Figma screens changed

The first version of this plan was about one thing: adding an asset by chatting. The screens show
that **the chat is the whole app**: onboarding, Wealth, a 9-part Zakat assessment, Hawl,
calculation, payments and history, and an 8-part Wasiyyah. The plan changes as follows:

1. **Most turns are taps, not typing.** Nearly every step has chips, pickers, sliders, counters,
   calendars or grouped amount fields. The free-text box ("Type your answer…") is always there, but
   it's the fallback. So the backend is mainly a **guided-flow engine that tells the app which
   component to show next**. AI is used at the edges, not on every turn.
2. **The chat is a way in, not where data lives.** "Every answer can be edited later" and the recap
   cards with ✎ on every line mean answers must be stored as normal records (profile, assets,
   liabilities, assessment answers, payments, Wasiyyah). Chat messages are a log on top.
3. **Wealth and Zakat ask different questions about the same thing.** Wealth records _what_ you own
   ("3-bedroom flat in Lekki, ₦120m, 50% yours"). Zakat later asks _how it's held_ ("to sell, for
   rent, or your home?"), which decides the rule. Today's `assets` table stores Zakat categories
   only, so it needs a Wealth layer (section 7.1).
4. **New data the backend doesn't hold yet:** ownership share on any asset, location, date
   acquired, original currency with an FX snapshot, liability repayment pattern, Zakat payments,
   Hawl cycles with Hijri dates, reminders, progress through each part, and everything in Wasiyyah.
5. **There are free questions as well as answers:** "Ask Ghina anything", "How did you get this?",
   "Why is my home excluded?", "What is Zakat?", "Why silver?". These need careful, grounded
   answers, not free AI opinions on fiqh (section 5.4).

The core decisions still hold. Our code decides what to ask next. The AI never writes data or does
Zakat maths. The user confirms before anything is saved. Out-of-scope items are left out of the
calculation with a warning (option a).

## 2. How it works

```
App ──► WebSocket /me/chat: { type: "turn", input: { answer | text | … } }
            │
            ▼
      Flow engine (our code)
        1. load conversation: which flow, which step, draft answers
        2. turn the input into an answer for the current step
             tap ─────────────► already structured, just validate
             text ──► our parser (numbers, "500k", dates, yes/no, chip labels)
                         └─ not understood ──► AI: parse text for this step   (5.1)
             free description of an asset ──► AI: extract asset fields      (5.2)
             a question, not an answer ──► answer it, then repeat the step   (5.4)
        3. validate with Zod, save the draft
        4. work out the next step from the flow definition (skip what's known or not needed)
        5. return the next step as a component description for the app to draw
            │
            ▼
      On a confirm step: write to the real tables (profile, assets, liabilities, payments…)
```

**Transport:** a WebSocket at `/me/chat` carries every conversation (start, open, list, turns).
It lets the server push: turns to the user's other devices now, and later "Ghina is typing…" while
the AI works, streamed answers, and reminders.

**AI calls per turn:** none for taps, which is most turns. One for typed answers our parser can't
handle. One for questions. This keeps the chat fast and cheap, and means it still mostly works if
the AI provider is down.

## 3. Flows and steps

A **flow** is a named, ordered set of steps written in TypeScript and checked by tests. A **step**
has:

| Part        | Meaning                                                                 |
| ----------- | ----------------------------------------------------------------------- |
| `id`        | stable, e.g. `zakat.money.sources`                                      |
| `prompt`    | reviewed text, with slots like `{displayCurrencyName}`                  |
| `component` | what the app draws (section 4) and its options                          |
| `binds`     | which fields the answer fills                                           |
| `when`      | condition for showing it, e.g. "only if the user owns gold"             |
| `prefill`   | what we already know (Wealth, Stecs profile, last year's answers)       |
| `skipIf`    | e.g. skip "How much in Opay?" if the connected balance is fresh         |
| `validate`  | the Zod schema for the answer                                           |
| `explain`   | optional reviewed note shown with the step (the ⓘ notes in the designs) |

Flows from the screens:

| Flow                   | Figma        | Steps (summary)                                                                                                           | Writes to                                    |
| ---------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `onboarding`           | 1.1–1.4      | intro, country, display currency, extra currencies, recap, choose path                                                    | `users`                                      |
| `wealth.add_asset`     | 2.1–2.3      | describe in your words or pick a category, missing fields one at a time, ownership, confirm                               | `assets`                                     |
| `wealth.add_liability` | 2.4          | type, amount, due pattern, note, confirm                                                                                  | `liabilities`                                |
| `wealth.overview`      | 2.5          | summary card and next-step chips                                                                                          | read only                                    |
| `zakat.assessment`     | 3.1–5.7, 6.2 | 9 parts: Money, Investments, Business, Debts & receivables, Livestock, Agriculture, Inheritance & gifts, Windfall, Review | `assets`, `liabilities`, `zakat_assessments` |
| `zakat.hawl`           | 6.1          | natural-language or Hijri date, confirm, reminder                                                                         | `users`, `hawl_cycles`                       |
| `zakat.result`         | 6.3–6.4      | result, step-by-step breakdown, follow-up questions                                                                       | `zakat_calculations`                         |
| `zakat.payment`        | 6.5          | amount, date, note, remaining balance                                                                                     | `zakat_payments`                             |
| `wasiyyah`             | 7.1–8.x      | 8 parts (later phase, section 10)                                                                                         | Wasiyyah tables                              |

**Navigation the screens need:**

- **Progress:** "Part 3 of 9", with the bar worked out from the flow's parts.
- **"All sections":** jump to any part. Each part has a status: not started, in progress, done or
  skipped.
- **Save and resume:** "stop at any time and pick up where you left off". The conversation keeps
  its place, and the home screen shows "Continue with Family".
- **Edit later:** the ✎ on a recap line opens that step again with the saved value, then returns to
  the recap. Editing something that affects a result (for example the Hawl date) marks the result as
  out of date.

## 4. Components (what the backend returns)

Every reply is a list of **messages**, each with a `component` and its data. The app has one
renderer per component. All names below come from the "Input patterns" notes in the designs.

| Component                            | Used in                | Data                                                                                   |
| ------------------------------------ | ---------------------- | -------------------------------------------------------------------------------------- |
| `text`                               | everywhere             | text                                                                                   |
| `info_card`                          | 1.1                    | title, items (icon, title, subtitle)                                                   |
| `note` (info, warning, explainer)    | 3.5, 4.3, 4.4, 5.3…    | text, tone                                                                             |
| `quick_replies`                      | everywhere             | options[] (label, value)                                                               |
| `chips` (single or multi)            | 2.3, 4.1, 4.2, 5.7…    | options[], multi, min                                                                  |
| `multi_select_card` with sticky Done | 1.3, 3.3, 4.5          | options[], selected[], "None of these"                                                 |
| `radio_card`                         | 4.1, 4.3, 5.4, 5.6     | options[]                                                                              |
| `search_picker`                      | 1.2                    | top picks, searchable list, "type it if missing"                                       |
| `amount`                             | many                   | currency, allowed currencies, estimate chips ("Roughly ₦100k", "I'm not sure")         |
| `grouped_amounts`                    | 3.3, 4.5               | one row per source, prefilled values with source ("Connected · Opay")                  |
| `two_field_card` (repeatable)        | 4.2, 5.1, 3.5          | fields[], "Add another"                                                                |
| `unit_field`                         | 3.4, 5.5, 5.6          | unit options, purity or unit chips, live estimate                                      |
| `slider`                             | 2.2, 5.4               | min, max, presets, "Enter exact"                                                       |
| `counter_list`                       | 5.4, 7.x               | rows with − / +                                                                        |
| `date`                               | 2.4, 5.7, 6.1          | calendar (Gregorian or Hijri), shortcut chips, natural-language input                  |
| `toggle_list`                        | 3.2, 5.2, 7.x          | rows with on/off and reason                                                            |
| `confirmation_card`                  | 2.1, 2.2               | rows (label, value, editable, "Not given yet")                                         |
| `recap_card`                         | 1.4, 3.6, 6.2          | rows with ✎ that point to step ids, status tags                                        |
| `saved_record_card`                  | 2.2                    | the record with Edit and Delete                                                        |
| `conversion_card`                    | 2.3                    | original value, converted value, rate, rate time                                       |
| `comparison_panel`                   | 3.6                    | Nisab (silver or gold) against your money                                              |
| `result_card`                        | 5.5, 5.6, 6.3          | headline amount, lines, status tag                                                     |
| `breakdown`                          | 6.4                    | numbered sections with expandable rows (included, not included and why, debts, result) |
| `path_cards`                         | 1.4                    | start another flow                                                                     |
| `person_card` (repeatable)           | 7.x                    | name, relationship, dates…                                                             |
| `status_list`                        | 2.6 (bank connections) | institution, status, last update, action                                               |

Each component has a Zod schema in the backend, and we share it with the app team as JSON Schema,
so both sides agree on the shape.

## 5. Where the AI is used

Four jobs, each behind one function in `src/ai/`. The provider is swappable (section 8).

### 5.1 Turning a typed answer into the current step's answer

Used only when our own parser fails. The AI gets the step's prompt, its options and its answer
schema, and returns an answer or "not understood". Examples:

- "around this time last year, mid-December" for the Hawl date. It returns a date, and the app
  shows "Is this the right day? I picked 20 Jumada al-Akhirah 1447".
- "the gold is 22 carat I think" for the purity chips: it returns 22.
- "my cousin borrowed it" for the receivable purpose: it returns `personal`.

Our parser handles the common cases first: numbers with commas, "500k", "2.5m", "₦", "$5,000",
yes/no, exact chip labels, and ISO and common date formats.

### 5.2 Understanding an asset described in the user's own words (2.1, 2.3)

"I have a 3-bedroom flat in Lekki. Bought it in 2019, worth about 120 million now" becomes the
category, name, value, currency, location and year acquired. Fields that weren't given show as "Not
given yet", and we ask for them one at a time. This is the extraction described in the first
version of this plan. It can return several items, which get queued, and it can say "this doesn't
fit any category", which leads to section 6.

### 5.3 Routing "Or tell me what you need…"

On home screens, a free request ("I want to record that I paid my Zakat") picks a flow and,
optionally, the first answers. It can only choose from our list of flows. If unsure, it offers 2–3
path cards.

### 5.4 Answering questions ("How did you get this?", "Why silver?", "What is Zakat?")

This is the riskiest job, because a wrong answer here is a wrong religious ruling. Rules:

- **"How did you get this?" and "Why is my home excluded?"** are answered from **our own data**:
  the calculation breakdown and the engine's `reason` on each line already explain them. The AI
  only puts the relevant lines into a sentence, and only those lines.
- **General questions** ("What is Zakat?", "Why silver?") are answered **only from a reviewed
  knowledge base**, written and approved by the Shariah Board, which includes "How Ghina decides".
  The AI picks the right entries and summarises them, and shows the source.
- **Anything not covered** gets a clear "I can't answer that one. Here's how to ask a scholar", and
  is logged so the content team can add an answer.
- Never: new rulings, opinions, or personal advice on what someone should do with their money.

### Voice (the microphone on every input)

The app can send a voice note as a `voice` turn (base64 audio). The server transcribes it, then
handles the transcript like typed text: our parser first, then the AI fallback (5.1). The Claude API
takes no audio input, so transcription needs its own speech-to-text provider behind the
`Transcriber` interface in `src/ai/types.ts`. **Provider not chosen yet**; until then voice turns
get `503`. The phone's built-in dictation, which sends `text`, keeps working meanwhile. The audio is
never stored, only the transcript.

## 6. Out-of-scope items (option a), as it fits the screens

- The **"Other"** chip in the category pickers (2.3, 4.2, 4.4, 5.7) and items the AI can't place
  both lead to the unclassified-item flow: explain, optionally take a value, save it in
  `unclassified_items`.
- They are **left out of the calculation** and shown in the result's **"Not included, and why"**
  section (6.4), with "Ask a scholar" wording. That section already exists in the design, so no new
  screen is needed.
- On the Review part (6.2), a status tag such as "1 item not included" sits alongside the existing
  "Hawl set", "Nisab reached" and "1 debt rule pending" tags.
- "Not seeing your country? Type it and I'll add it" (1.2) is the same idea for countries: save what
  they typed, use a safe default currency, and flag it for the team.

## 7. Data model changes

### 7.1 Wealth items and their Zakat treatment

Recommendation: **one `assets` row per thing the user owns**, holding both layers.

- **Wealth fields (new columns):** `wealth_type` (the 15 user-facing types from 2.3: cash, savings,
  bank account, digital wallet, investments, gold, silver, crypto, real estate, land, business
  asset, business inventory, receivables, vehicle, other), `value` in its **original currency**,
  `ownership_type` (only me, jointly, through my business), `ownership_share`, `location`,
  `acquired_on`, `source` (manual, connected, chat).
- **Zakat fields (existing):** `category` and `details`. These become **nullable until assessed**.
  Some Wealth types map directly (cash becomes monetary / cash). Others need Zakat questions first
  (real estate could be a home, which is personal use, or a property held for sale or rent).
- **Ownership share applies in the engine** to every category (50% of the flat, 60% of the herd).
  Today only livestock has a share.
- Assets created in the Zakat assessment or Wasiyyah ("Also add to my Wealth") use the same table,
  so Wealth, Zakat and Wasiyyah see the same list, as 3.2 and 9.1 show.

The existing REST endpoints keep working. They write both layers at once, as they do now.

### 7.2 Other new or changed tables

| Table or change                                                                                                                                                                      | Why (Figma)                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| `liabilities`: `repayment` (monthly with no end, fixed due date, no fixed date), `notes` already exists                                                                              | 2.4                                   |
| `fx_snapshots` on assets: rate and time used to convert                                                                                                                              | 2.3 "Rate updated 09 Dec 2026, 14:00" |
| `zakat_assessments`: one per Hawl. Status of each part, the answers that aren't assets ("owns gold: no", "has pension: yes, locked"), which assets were included or excluded and why | 3.1–3.6, 6.2                          |
| `hawl_cycles`: start, end, Gregorian and Hijri, status, linked calculation                                                                                                           | 6.1, 6.6                              |
| `asset_clocks`: assets with their own one-year clock (pension lump sum, inheritance, receivables)                                                                                    | 3.5, 5.7                              |
| `zakat_payments`: amount, date, note, linked Hawl and calculation                                                                                                                    | 6.5, 6.6                              |
| `reminders`: type, due date, on or off                                                                                                                                               | 6.1, 6.6                              |
| `unclassified_items`                                                                                                                                                                 | section 6                             |
| `conversations`: user, flow, current step, draft answers (jsonb), queue, status, part statuses                                                                                       | every flow                            |
| `conversation_messages`: role, components sent, input received, parse result                                                                                                         | log and resume                        |
| `bank_connections` (P1, conditional): institution, status, last update                                                                                                               | 2.6                                   |
| Wasiyyah tables (later phase)                                                                                                                                                        | 7–8                                   |

### 7.3 Values that aren't exact

The designs allow "I'm not sure", "Roughly ₦100k", "Not sure" for purity, and "Same as last year".
Each stored value gets a `confidence`: exact, estimate or unknown. The engine needs a rule for each
"unknown" (for example, unknown gold purity). **Those rules are for the Shariah Board.** Until they
decide, the result shows "rule pending", like the existing `pendingRules`.

## 8. AI provider and module

**Chosen: Claude Haiku 5.5** (`claude-haiku-5-5`, $0.10 / $0.50 per million input / output tokens),
with JSON-schema output and low effort. Built so far: job 5.1 for choice steps, in
`src/ai/claude.ts` behind the `AnswerResolver` interface (`src/ai/types.ts`), called from
`src/chat/assist.ts`. Env: `ANTHROPIC_API_KEY` (unset = AI off), `GHINA_AI_MODEL`,
`GHINA_AI_TIMEOUT_MS`.

- `src/ai/` exposes `parseStepAnswer`, `extractAssets`, `routeRequest` and `answerQuestion`. The
  rest of the code doesn't know the provider.
- Config comes from env. Chat still works with only taps and our own parser if AI is switched off
  or down.
- Fixed instructions, the category list, the glossary of local terms (PiggyVest, ajo/esusu, Opay…)
  and the knowledge base go in the cacheable part of the prompt.
- We log latency, tokens and whether the output passed its schema. User text appears in debug logs
  only.

## 9. Failure handling, privacy and limits

| Situation                             | What happens                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------- |
| Typed answer not understood twice     | Show the step's tap component on its own, with no free text                                  |
| AI down                               | Taps and our parser keep working. Typed descriptions ask the user to pick a category instead |
| Question we can't answer              | "I can't answer that one" and a way to ask a scholar. Logged for the content team            |
| Answer fails validation               | Say why, ask again                                                                           |
| Editing something a result depends on | Mark the result out of date, offer to recalculate                                            |
| Too much input or too many requests   | Message length limit, turn limit, rate limit per user                                        |

Privacy: financial and family data falls under the NDPA. Use a provider with no training on our
data and short retention. Send only the current step and the needed context, never the whole
profile. Delete conversation logs after a set period (e.g. 90 days). Records stay until the user
deletes them.

## 10. Build order

1. **Flow engine** ✅ built: `src/chat/` (engine, components, parser, onboarding flow),
   the chat runs over a WebSocket at `/me/chat` (protocol in `docs/API.md`), with turns pushed to the
   user's other devices. When Ghina runs on more than one server, that push needs a shared channel
   (e.g. Redis pub/sub); a single server needs nothing extra. AI fallback for typed text on choice steps ✅ built (5.1). Not yet: message retention job, rate limits. Original scope: conversation tables, step and flow definitions, component schemas, our own
   parser, navigation (progress, jump, resume, edit from recap). Tested with the **onboarding**
   flow, which needs no AI and no new domain tables.
2. **Wealth:** the Wealth layer on `assets` (7.1), ownership share in the engine, FX snapshot, the
   add-asset and add-liability flows, and **AI jobs 5.1 and 5.2** with the test set and provider
   choice.
3. **Zakat assessment:** `zakat_assessments`, the 9 parts, reuse of Wealth data, `asset_clocks`,
   the Nisab check after Money, unclassified items.
4. **Hawl, result, payments and history:** Hijri dates, `hawl_cycles`, breakdown, `zakat_payments`,
   reminders.
5. **Questions:** knowledge base content from the Shariah Board, AI jobs 5.3 and 5.4.
6. **Wasiyyah:** its own data model and plan (family, declarations, estate, one-third check,
   executor, versioned PDF documents).
7. **Bank connections** (P1, conditional).

Steps 4 and 5 can run in parallel once step 3 is in. Step 6 can start any time after step 1.

## 11. Testing

- **Flow tests:** every path through every flow with taps only, including skip, jump, resume and
  edit-from-recap.
- **Parser tests:** amounts, dates (including Hijri), yes/no and chip matching.
- **AI test set:** 100+ real-style typed answers and descriptions per flow (Pidgin, code-switching,
  vague amounts, several items, corrections), with the expected result. Run against the real
  provider on demand.
- **Question tests:** for each knowledge-base entry, questions that should be answered from it, and
  questions that must be refused.
- **Engine tests:** ownership share, the new "unknown" rules once agreed, unclassified items
  excluded.

## 12. Open questions

1. **Wealth and Zakat layers (7.1):** agree on the 15 Wealth types and how each maps to a Zakat
   category or a Zakat question.
2. **Shariah Board:** rules for "unknown" values (purity, "I'm not sure"); the pending rules already
   in the designs (debt deduction, long-term crypto, mixed watering); and the knowledge base for
   "How Ghina decides" and the question answering.
3. **Hijri dates:** which calendar (Umm al-Qura or local sighting) and which library.
4. **"Same as last year":** copy last year's answer as is, or show it for re-confirmation?
5. **Out-of-date results:** when a user edits an answer after calculating, recalculate
   automatically or ask?
6. **Wasiyyah:** in this backend or a separate service? PDF generation, legal wording, versions.
7. **Bank connections:** which provider, and is it in V1?
8. **Languages:** English only at launch (with Pidgin understood), or also Hausa, Yoruba and Igbo?
9. **AI provider contract:** confirm retention and no-training terms before real user data is sent.
