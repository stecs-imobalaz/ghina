# Ghina API reference

Every sample request and response below was recorded from a running Ghina server.

- **Base URL:** `http://localhost:3000` locally; your deployed host elsewhere.
- **Content type:** send `Content-Type: application/json` with every request body. Responses are JSON,
  except `204 No Content`.
- **Money** is always `{ "amount": <integer minor units>, "currency": "<ISO 4217>" }`.
  ₦2,500,000 is `{ "amount": 250000000, "currency": "NGN" }`.
- **Dates** are `YYYY-MM-DD`. **Timestamps** are ISO 8601 in UTC.

## Authentication

| Routes                 | How to authenticate                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------- |
| `/`, `/health`         | None                                                                                  |
| `/auth/token`          | None (send the customer's Stecs token in the body)                                    |
| `/auth/logout`         | `Authorization: Bearer <Ghina token>`                                                 |
| `/me/**`               | `Authorization: Bearer <Ghina token>`                                                 |
| `/me/chat` (WebSocket) | Bearer header on the upgrade, or an `auth` message (see [Chat](#chat-websocket))      |
| `/admin/**`            | `X-Admin-Key: <GHINA_ADMIN_KEY>` (if the key is unset, every admin route returns 403) |

Flow: the app exchanges the customer's Stecs token at `POST /auth/token` and gets back a Ghina
token (`ghina_…`). It sends that token on every `/me` request. The token lasts
`GHINA_TOKEN_TTL_SECONDS` (default 3600); when it expires, exchange a Stecs token again.

## Errors

Every error has the same shape:

```json
{ "error": "Asset not found" }
```

Validation errors also list the fields that failed:

```json
{
  "error": "Validation failed",
  "issues": [{ "path": "weightGrams", "message": "Give either weightGrams or marketValue" }]
}
```

| Status | When                                                                                  |
| ------ | ------------------------------------------------------------------------------------- |
| 400    | The body or query failed validation, or the request breaks a rule (see each endpoint) |
| 401    | The token is missing, unknown or expired, or Stecs rejected the token                 |
| 403    | The admin key is missing or wrong                                                     |
| 404    | No such record for this user, an id that isn't a UUID, or an unknown route            |
| 422    | Zakat can't be worked out yet: no market prices, or a missing FX rate                 |
| 502    | stecs-backend's reply was missing the customer id                                     |
| 503    | stecs-backend could not be reached or was too slow                                    |
| 500    | Unexpected server error (`{ "error": "Internal server error" }`)                      |

---

## Service

### `GET /`

Response `200`

```json
{ "name": "ghina", "status": "ok", "docs": "/health" }
```

### `GET /health`

Response `200`

```json
{ "status": "ok", "uptime": 0.927894917 }
```

---

## Auth

### `POST /auth/token`

Exchanges a Stecs customer token for a Ghina token. On first use this creates the Ghina user for
that customer. After that it refreshes their email and name from Stecs.

Request

```json
{ "stecsToken": "<Stecs customer token>" }
```

Response `201`

```json
{
  "accessToken": "ghina_6ac9Hklo7-…",
  "tokenType": "Bearer",
  "expiresAt": "2026-12-10T15:50:17.281Z",
  "user": {
    "id": "466c2ec0-54b0-4ba5-b71b-6a5ad9298a14",
    "stecsCustomerId": "1042",
    "email": "aisha@example.com",
    "name": "Aisha Bello",
    "countryOfResidence": null,
    "displayCurrency": "NGN",
    "hawlStartDate": null,
    "additionalCurrencies": [],
    "createdAt": "2026-12-10T14:50:17.277Z",
    "updatedAt": "2026-12-10T14:50:17.277Z"
  }
}
```

Errors

- `400`: `stecsToken` is missing.

  ```json
  {
    "error": "Validation failed",
    "issues": [
      { "path": "stecsToken", "message": "Invalid input: expected string, received undefined" }
    ]
  }
  ```

- `401`: `{ "error": "Your Stecs session is invalid or has ended. Sign in to Stecs again." }`
- `502`: `{ "error": "Could not check your Stecs session." }`
- `503`: `{ "error": "Could not check your Stecs session. Try again shortly." }`

### `POST /auth/logout`

Ends the session for the Ghina token sent. Auth: Bearer. No body.

Response `204`, empty. After logout, that token gets:

```json
{ "error": "Your Ghina token is invalid or has expired. Get a new one from /auth/token." }
```

If no token was sent at all, the response is `401`:
`{ "error": "Send your Ghina token as Authorization: Bearer <token>" }`

---

## Profile

### `GET /me`

Auth: Bearer.

Response `200`

```json
{
  "id": "466c2ec0-54b0-4ba5-b71b-6a5ad9298a14",
  "stecsCustomerId": "1042",
  "email": "aisha@example.com",
  "name": "Aisha Bello",
  "countryOfResidence": null,
  "countryOfResidenceOther": null,
  "displayCurrency": "NGN",
  "hawlStartDate": null,
  "additionalCurrencies": [],
  "createdAt": "2026-12-10T14:50:17.277Z",
  "updatedAt": "2026-12-10T14:50:17.277Z"
}
```

### `PATCH /me`

Auth: Bearer. Every field is optional. Fields you leave out stay as they are.

| Field                     | Type                     | Notes                                               |
| ------------------------- | ------------------------ | --------------------------------------------------- |
| `countryOfResidence`      | 2-letter code or `null`  | e.g. `NG`                                           |
| `countryOfResidenceOther` | string (1–100) or `null` | A country not in Ghina's list, as the user typed it |
| `displayCurrency`         | 3-letter code            | Zakat is worked out in this currency                |
| `additionalCurrencies`    | array of 3-letter codes  |                                                     |
| `hawlStartDate`           | `YYYY-MM-DD` or `null`   | Start of the Zakat year; `null` clears it           |

Request

```json
{
  "countryOfResidence": "NG",
  "displayCurrency": "NGN",
  "additionalCurrencies": ["USD"],
  "hawlStartDate": "2025-03-01"
}
```

Response `200`: the updated user

```json
{
  "id": "466c2ec0-54b0-4ba5-b71b-6a5ad9298a14",
  "stecsCustomerId": "1042",
  "email": "aisha@example.com",
  "name": "Aisha Bello",
  "countryOfResidence": "NG",
  "countryOfResidenceOther": null,
  "displayCurrency": "NGN",
  "hawlStartDate": "2025-03-01",
  "additionalCurrencies": ["USD"],
  "createdAt": "2026-12-10T14:50:17.277Z",
  "updatedAt": "2026-12-10T14:50:17.298Z"
}
```

---

## Assets

Every asset has a `category`, a `label` (1–200 characters), and the fields that category needs
(listed under [Asset categories](#asset-categories)). Two optional fields apply to every category:

- `includeInZakat` (boolean, default `true`)
- `notes` (string up to 2000 characters, or `null`)

In responses, the category's fields appear alongside `id`, `userId`, `category`, `label`,
`includeInZakat`, `notes`, `createdAt` and `updatedAt`.

### `GET /me/assets`

Auth: Bearer. Returns the user's assets, oldest first.

Response `200`

```json
{
  "assets": [
    {
      "amount": { "amount": 250000000, "currency": "NGN" },
      "source": "manual",
      "holdingType": "bank_account",
      "id": "b51f713a-48c1-4557-b0a8-170c360d2483",
      "userId": "466c2ec0-54b0-4ba5-b71b-6a5ad9298a14",
      "category": "monetary",
      "label": "GTBank savings",
      "includeInZakat": true,
      "notes": null,
      "createdAt": "2026-12-10T14:50:17.319Z",
      "updatedAt": "2026-12-10T14:50:17.319Z"
    },
    {
      "karat": 22,
      "metal": "gold",
      "weightGrams": 120,
      "id": "39ad61ca-ef42-426e-b811-6328c19366d4",
      "userId": "466c2ec0-54b0-4ba5-b71b-6a5ad9298a14",
      "category": "gold_silver",
      "label": "Gold jewellery",
      "includeInZakat": true,
      "notes": null,
      "createdAt": "2026-12-10T14:50:17.325Z",
      "updatedAt": "2026-12-10T14:50:17.325Z"
    }
  ]
}
```

### `POST /me/assets`

Auth: Bearer.

Request (bank account)

```json
{
  "category": "monetary",
  "label": "GTBank savings",
  "holdingType": "bank_account",
  "amount": { "amount": 250000000, "currency": "NGN" },
  "source": "manual"
}
```

Response `201`

```json
{
  "amount": { "amount": 250000000, "currency": "NGN" },
  "source": "manual",
  "holdingType": "bank_account",
  "id": "b51f713a-48c1-4557-b0a8-170c360d2483",
  "userId": "466c2ec0-54b0-4ba5-b71b-6a5ad9298a14",
  "category": "monetary",
  "label": "GTBank savings",
  "includeInZakat": true,
  "notes": null,
  "createdAt": "2026-12-10T14:50:17.319Z",
  "updatedAt": "2026-12-10T14:50:17.319Z"
}
```

Request (gold)

```json
{
  "category": "gold_silver",
  "label": "Gold jewellery",
  "metal": "gold",
  "weightGrams": 120,
  "karat": 22
}
```

Error `400` (gold sent without a weight or a value)

```json
{
  "error": "Validation failed",
  "issues": [{ "path": "weightGrams", "message": "Give either weightGrams or marketValue" }]
}
```

### `GET /me/assets/:assetId`

Auth: Bearer. Response `200`: one asset, in the same shape as in the list.

Error `404`: `{ "error": "Asset not found" }`. This covers an unknown id, another user's asset,
and an id that isn't a UUID.

### `PATCH /me/assets/:assetId`

Auth: Bearer. Send only the fields to change. `null` clears an optional field. The result must
still be valid for the asset's category.

Request

```json
{ "amount": { "amount": 300000000, "currency": "NGN" }, "notes": "Updated after December salary" }
```

Response `200`

```json
{
  "amount": { "amount": 300000000, "currency": "NGN" },
  "source": "manual",
  "holdingType": "bank_account",
  "id": "b51f713a-48c1-4557-b0a8-170c360d2483",
  "userId": "466c2ec0-54b0-4ba5-b71b-6a5ad9298a14",
  "category": "monetary",
  "label": "GTBank savings",
  "includeInZakat": true,
  "notes": "Updated after December salary",
  "createdAt": "2026-12-10T14:50:17.319Z",
  "updatedAt": "2026-12-10T14:50:17.342Z"
}
```

Errors

- `400` when changing the category:
  `{ "error": "An asset’s category cannot change. Delete it and add a new one." }`
- `400` when validation fails (shape under [Errors](#errors)).
- `404`: `{ "error": "Asset not found" }`

### `DELETE /me/assets/:assetId`

Auth: Bearer. Response `204`, empty. Error `404`: `{ "error": "Asset not found" }`

### Asset categories

`?` marks an optional field. `Money` is `{ amount, currency }`. `Sale` is
`{ proceeds: Money, date: "YYYY-MM-DD" }`.

| `category`                | Fields                                                                                                                                                                                                                      |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `monetary`                | `holdingType`: `bank_account` \| `digital_wallet` \| `cash` \| `foreign_currency` \| `cooperative_savings` \| `pension_payment`; `amount`: Money; `source`: `manual` \| `connected`                                         |
| `gold_silver`             | `metal`: `gold` \| `silver`; `weightGrams?` (> 0); `karat?` (1–24); `fineness?` (0–1); `marketValue?`: Money. Send at least one of `weightGrams` or `marketValue`                                                           |
| `pension`                 | `accessible`: boolean; `withdrawable?`: Money; `lumpSums?`: `[{ amount: Money, receivedOn: date }]`                                                                                                                         |
| `crypto`                  | `coinTypes`: non-empty array of `bitcoin` \| `stablecoin` \| `other`; `holdingStyle`: `traded` \| `long_term`; `marketValue`: Money; `sales?`: Sale[]                                                                       |
| `appreciation_investment` | `investmentTypes`: non-empty array of `shares` \| `sukuk_bonds` \| `land_property` \| `commodities` \| `other`; `currentValue?`: Money; `sales?`: Sale[]                                                                    |
| `real_estate_investment`  | `purpose`: `sale` \| `income` \| `resale`; `currentValue?`: Money; `sales?`: Sale[]; `rentalCashHeld?`: Money                                                                                                               |
| `trade_goods`             | `tradedTypes`: non-empty string array; `marketValue`: Money; `hasSupplierDebts`: boolean                                                                                                                                    |
| `business_assets`         | `inventoryValue?`, `businessCash?`, `receivables?`: Money                                                                                                                                                                   |
| `receivable`              | `purpose`: `business` \| `personal`; `amountOwed`: Money; `receivedOn?`: date; `amountReceived?`: Money                                                                                                                     |
| `animal_farming`          | `stockValue?`, `eggIncome?`: Money                                                                                                                                                                                          |
| `received_asset`          | `source`: `inheritance` \| `gift` \| `waqf`; `assetType`: `cash` \| `property` \| `shares_business` \| `livestock` \| `other`; `valueToday`: Money; `receivedOn`: date                                                      |
| `personal_use`            | `kind`: `home` \| `vehicle` \| `jewellery` \| `other`; `value?`: Money                                                                                                                                                      |
| `livestock`               | `animal`: `camel` \| `cattle` \| `sheep_goat`; `headCount`: integer ≥ 0; `ownershipShare`: percentage (> 0, up to 100); `herdSizeReachedOn`: date                                                                           |
| `agricultural`            | `crop`: string; `watering`: `rain` \| `irrigated` \| `mixed`; `dominantWatering?`: `rain` \| `irrigated`; `quantity` (> 0); `unit`: `kg` \| `bag_50kg` \| `bag_100kg` \| `tonne`; `harvestedOn`: date; `pricePerKg?`: Money |
| `windfall`                | `obtainedBy`: `found` \| `mined`; `metal?`: `gold` \| `silver`; `quantityGrams?` (> 0); `value`: Money; `obtainedOn`: date                                                                                                  |

---

## Liabilities

| Field     | Type                                                                                                                                                            |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`   | string, 1–200 characters                                                                                                                                        |
| `type`    | `personal_loan` \| `mortgage` \| `vehicle_financing` \| `cooperative_debt` \| `credit_facility` \| `family_debt` \| `outstanding_bill` \| `supplier` \| `other` |
| `amount`  | Money                                                                                                                                                           |
| `dueDate` | optional, `YYYY-MM-DD` or `null`                                                                                                                                |
| `notes`   | optional, string up to 2000 characters, or `null`                                                                                                               |

### `GET /me/liabilities`

Auth: Bearer.

Response `200`

```json
{
  "liabilities": [
    {
      "id": "6643fda5-8e3b-4b8b-a4fc-b5de9902a882",
      "userId": "466c2ec0-54b0-4ba5-b71b-6a5ad9298a14",
      "type": "family_debt",
      "label": "Loan from brother",
      "amount": { "amount": 30000000, "currency": "NGN" },
      "dueDate": "2027-01-31",
      "notes": null,
      "createdAt": "2026-12-10T14:50:17.357Z",
      "updatedAt": "2026-12-10T14:50:17.357Z"
    }
  ]
}
```

### `POST /me/liabilities`

Auth: Bearer.

Request

```json
{
  "label": "Loan from brother",
  "type": "family_debt",
  "amount": { "amount": 30000000, "currency": "NGN" },
  "dueDate": "2027-01-31"
}
```

Response `201`: the liability, in the same shape as in the list.

### `GET /me/liabilities/:liabilityId`

Auth: Bearer. Response `200`: one liability. Error `404`: `{ "error": "Liability not found" }`

### `PATCH /me/liabilities/:liabilityId`

Auth: Bearer. Send only the fields to change. `null` clears `dueDate` or `notes`.

Request

```json
{ "dueDate": null, "notes": "No fixed date" }
```

Response `200`

```json
{
  "id": "6643fda5-8e3b-4b8b-a4fc-b5de9902a882",
  "userId": "466c2ec0-54b0-4ba5-b71b-6a5ad9298a14",
  "type": "family_debt",
  "label": "Loan from brother",
  "amount": { "amount": 30000000, "currency": "NGN" },
  "dueDate": null,
  "notes": "No fixed date",
  "createdAt": "2026-12-10T14:50:17.357Z",
  "updatedAt": "2026-12-10T14:50:17.369Z"
}
```

### `DELETE /me/liabilities/:liabilityId`

Auth: Bearer. Response `204`, empty. Error `404`: `{ "error": "Liability not found" }`

---

## Chat (WebSocket)

The chat screens are driven by the backend over one WebSocket per app session. The app starts a
**flow** (a guided conversation), draws the **messages** it gets back, and sends the user's input as
**turns**. Most turns are taps; the free-text box is always there as well. Answers are saved to the
normal records as the flow goes (the onboarding flow saves the profile), so `GET /me` and the other
endpoints always show the current data.

Flows available now:

| Flow         | Figma   | What it does                                                                    |
| ------------ | ------- | ------------------------------------------------------------------------------- |
| `onboarding` | 1.1–1.4 | Introduction, country, display currency, extra currencies, recap, choose a path |

### Connecting

```
ws://localhost:3000/me/chat        (wss:// in production)
```

Sign in one of two ways:

1. **Header (preferred):** send `Authorization: Bearer <Ghina token>` with the upgrade request. A
   bad or expired token is refused with HTTP `401` before the socket opens.
2. **First message:** for clients that can't set headers on a WebSocket (browsers), open without
   the header and send `{ "type": "auth", "token": "<Ghina token>" }` within 10 seconds.

Either way the server answers `{ "type": "ready", "userId": "…" }`. Don't put the token in the URL:
URLs end up in logs.

The token is checked again on every message. When it expires or is revoked by `POST /auth/logout`,
the server sends an `error` with status `401` and closes the socket with code **4001**. Get a new
token from `POST /auth/token` and reconnect.

| Close code | Meaning                                                                            |
| ---------- | ---------------------------------------------------------------------------------- |
| `4001`     | Sign in again: bad or expired token, a request before `auth`, or no `auth` in 10 s |
| `1001`     | Server shutting down: reconnect                                                    |
| `1009`     | Message too large (over 3 MB)                                                      |

The server pings every 30 seconds and drops sockets that don't answer (WebSocket clients answer
pings automatically). After a reconnect, send `open` for the conversation on screen to catch up.

### Requests and replies

Every message is JSON. Requests carry a `requestId` of your choice (1–100 characters); each gets
exactly one reply with the same `requestId`: the result, or an `error`. Messages from one socket are
handled in the order sent.

| Request                                                      | Reply                                                       |
| ------------------------------------------------------------ | ----------------------------------------------------------- |
| `{ "type": "start", "requestId", "flow" }`                   | `conversation`: the new conversation and its first messages |
| `{ "type": "open", "requestId", "conversationId" }`          | `conversation`: the conversation and its whole transcript   |
| `{ "type": "list", "requestId", "flow"?, "status"? }`        | `conversations`: most recently active first, at most 50     |
| `{ "type": "turn", "requestId", "conversationId", "input" }` | `turn`: the conversation and the new messages               |
| `{ "type": "ping", "requestId"? }`                           | `pong`                                                      |

`list` with `"flow": "onboarding", "status": "paused"` finds a conversation to offer "Continue".

**Other devices.** After `start`, `open` or `turn`, the socket follows that conversation. When the
same user plays a turn from another device, this socket gets the same `turn` message **without** a
`requestId`. Add its messages to the screen the same way.

### Errors

```json
{
  "type": "error",
  "requestId": "r7",
  "status": 409,
  "error": "That question has already been answered",
  "details": { "currentStepId": "country" }
}
```

`status` uses HTTP meanings. The socket stays open except for `401`.

| `status` | When                                                                                                                                                                         |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`    | Not JSON, an unknown request type or invalid fields (`issues` lists them, as in REST), a tapped value that wasn't offered, or an unknown `stepId`/`partId`                   |
| `401`    | Not signed in, or the token expired (the socket then closes with 4001)                                                                                                       |
| `404`    | No such flow, or no such conversation for this user                                                                                                                          |
| `409`    | The tap was for a step already answered (`details.currentStepId`); another turn was saved at the same moment (open the conversation again); or the conversation has finished |
| `429`    | More than 30 messages in 10 seconds                                                                                                                                          |

### Turn inputs

The `input` of a `turn` request is one of:

| `type`   | Fields                         | When                                                                                                         |
| -------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `answer` | `stepId`, `value`              | A tap. `value` is an option's `value`, or an array for `multi_select`                                        |
| `text`   | `text`, `stepId`?              | Typed or dictated text (1–2000 characters) for the current step                                              |
| `voice`  | `audio`, `mimeType`, `stepId`? | A voice note: base64 `audio` (up to 2 MB), `mimeType` `audio/*` (e.g. `audio/ogg; codecs=opus`, `audio/mp4`) |
| `edit`   | `stepId`                       | ✎ on a recap row: ask that step again, then return to the recap                                              |
| `goto`   | `partId`                       | "All sections": jump to the start of a part                                                                  |
| `pause`  |                                | "Later" / "Maybe later": keep the place and stop                                                             |
| `resume` |                                | Coming back: shows the current step again                                                                    |

Typed text is read first by Ghina's own parser (country and currency names, codes, "UK", "naira",
"dollars and pounds", yes/no, "none"). A partial match that fits several options ("United") comes
back as "Which one do you mean?" with chips.

If the parser can't read it, the AI (Claude Haiku 5.5) gets the step's question, its options and
the user's words, and may only pick from those options ("I dey stay for Lagos" → Nigeria). An answer
read by the AI is followed by a Ghina bubble such as `I took that as “Nigeria”.` so the user can
catch a wrong guess and change it from the recap. If the AI can't read it either, Ghina replies with
a short clarifying question (or "Sorry, I didn't quite get that") and shows the options again;
nothing is saved. Without `ANTHROPIC_API_KEY`, or when the AI is slow or down, only the parser runs.

A `voice` note is transcribed on the server, then handled exactly like typed text. Its bubble is a
`user_text` with `"voice": true` holding the transcript. The audio is not stored. Errors: `503`
voice notes not switched on yet, `413` too long, `422` nothing heard, `502` transcription failed.
Type the answer instead in each case.

### Messages and components

Every chat message is `{ seq, role, stepId, component, createdAt }`. `role` is `assistant` (Ghina)
or `user` (what the user typed, or the label of what they tapped). `component.type` says what to
draw:

| `type`          | Draw                                                           | Takes an answer                |
| --------------- | -------------------------------------------------------------- | ------------------------------ |
| `text`          | A Ghina chat bubble                                            | no                             |
| `user_text`     | The user's bubble; `voice: true` for a voice note's transcript | no                             |
| `info_card`     | Titled card with icon rows (1.1)                               | no                             |
| `note`          | ⓘ note; `tone` is `info` or `warning` (amber)                  | no                             |
| `quick_replies` | Chips                                                          | one `value`                    |
| `search_picker` | Top picks as chips, plus a searchable sheet (1.2)              | one `value`                    |
| `multi_select`  | Checkbox card with sticky "Done · n selected" (1.3)            | array of `value`s; `[]` = none |
| `recap_card`    | Rows with ✎ (1.4). ✎ sends an `edit` input                     | no                             |
| `path_cards`    | Large cards that start another flow (1.4)                      | one `value`                    |

Components that take an answer carry a `stepId`; send it back with the tap. The JSON Schema for
every component is exported from `src/chat/components.ts` (`componentJsonSchema()`).

### Conversation object

```json
{
  "id": "324ef3dd-ddbf-4204-a5ae-a7b53baf26d7",
  "flow": "onboarding",
  "status": "active",
  "awaiting": { "stepId": "country", "placeholder": "Type your country…" },
  "progress": {
    "title": "Profile setup",
    "current": { "id": "country", "label": "Country", "number": 1, "of": 2 },
    "parts": [
      { "id": "country", "label": "Country", "status": "not_started" },
      { "id": "currencies", "label": "Currencies", "status": "not_started" }
    ]
  },
  "createdAt": "2026-12-11T10:26:05.933Z",
  "updatedAt": "2026-12-11T10:26:05.948Z",
  "completedAt": null
}
```

- `status`: `active`, `paused` (the user chose "Maybe later") or `completed`.
- `awaiting`: the step waiting for an answer and the placeholder for the text box; `null` once
  completed.
- `progress`: for the "Profile setup · Part 1 of 2" bar and the "All sections" menu. `current` is
  `null` on steps outside any part (the introduction and the recap). Part `status` is
  `not_started`, `in_progress` or `done`.

### Example session

Send

```json
{ "type": "start", "requestId": "r1", "flow": "onboarding" }
```

Receive

```json
{
  "type": "conversation",
  "requestId": "r1",
  "conversation": {
    "id": "324ef3dd-…",
    "status": "active",
    "awaiting": { "stepId": "intro", "placeholder": "Ask Ghina anything…" },
    "…": "…"
  },
  "messages": [
    {
      "seq": 133,
      "role": "assistant",
      "stepId": "intro",
      "component": {
        "type": "text",
        "text": "Assalamu alaikum, Aisha. I’m Ghina, your Shariah-compliant wealth companion in Stecs."
      },
      "createdAt": "2026-12-11T10:26:05.933Z"
    },
    {
      "seq": 134,
      "role": "assistant",
      "stepId": "intro",
      "component": {
        "type": "info_card",
        "title": "Here’s how I can help",
        "items": [
          {
            "icon": "wealth",
            "title": "Wealth",
            "subtitle": "Record what you own and owe, in any currency"
          },
          "…"
        ]
      },
      "createdAt": "2026-12-11T10:26:05.933Z"
    },
    {
      "seq": 135,
      "role": "assistant",
      "stepId": "intro",
      "component": {
        "type": "note",
        "tone": "info",
        "text": "My calculations follow the methodology approved by the Stecs Shariah Board. Tap “How Ghina decides” to read it."
      },
      "createdAt": "2026-12-11T10:26:05.933Z"
    },
    {
      "seq": 136,
      "role": "assistant",
      "stepId": "intro",
      "component": {
        "type": "text",
        "text": "Setup takes about 2 minutes. You can stop at any time and pick up where you left off."
      },
      "createdAt": "2026-12-11T10:26:05.933Z"
    },
    {
      "seq": 137,
      "role": "assistant",
      "stepId": "intro",
      "component": {
        "type": "quick_replies",
        "stepId": "intro",
        "options": [
          { "label": "Let’s set up", "value": "start" },
          { "label": "How Ghina decides", "value": "how" },
          { "label": "Maybe later", "value": "later" }
        ]
      },
      "createdAt": "2026-12-11T10:26:05.933Z"
    }
  ]
}
```

Later, on the `country` step, send typed text

```json
{
  "type": "turn",
  "requestId": "r3",
  "conversationId": "324ef3dd-…",
  "input": { "type": "text", "text": "I live in the UK" }
}
```

Receive

```json
{
  "type": "turn",
  "requestId": "r3",
  "conversation": {
    "status": "active",
    "awaiting": { "stepId": "display_currency", "placeholder": "Type a currency…" },
    "progress": {
      "current": { "id": "currencies", "label": "Currencies", "number": 2, "of": 2 },
      "…": "…"
    },
    "…": "…"
  },
  "messages": [
    {
      "seq": 141,
      "role": "user",
      "stepId": "country",
      "component": { "type": "user_text", "text": "I live in the UK" },
      "createdAt": "2026-12-11T10:26:05.961Z"
    },
    {
      "seq": 142,
      "role": "assistant",
      "stepId": "display_currency",
      "component": {
        "type": "text",
        "text": "Thanks. Should I show your totals in British Pound (£), or would you prefer Nigerian Naira (₦)?"
      },
      "createdAt": "2026-12-11T10:26:05.961Z"
    },
    {
      "seq": 143,
      "role": "assistant",
      "stepId": "display_currency",
      "component": {
        "type": "quick_replies",
        "stepId": "display_currency",
        "options": [
          { "label": "British Pound (£)", "value": "GBP" },
          { "label": "Nigerian Naira (₦)", "value": "NGN" },
          { "label": "Another currency", "value": "other" }
        ]
      },
      "createdAt": "2026-12-11T10:26:05.961Z"
    }
  ]
}
```

When a flow finishes on a path card, the `turn` reply also has a `handoff`: the flow to start next
with `start`. `available` is `false` until that flow is built.

```json
{
  "type": "turn",
  "requestId": "r6",
  "conversation": {
    "status": "completed",
    "awaiting": null,
    "completedAt": "2026-12-11T10:26:05.989Z",
    "…": "…"
  },
  "messages": [
    {
      "seq": 150,
      "role": "user",
      "stepId": "summary",
      "component": { "type": "user_text", "text": "Calculate my Zakat" },
      "createdAt": "2026-12-11T10:26:05.987Z"
    }
  ],
  "handoff": { "flow": "zakat.assessment", "available": false }
}
```

---

## Zakat

### `GET /me/zakat/nisab`

Auth: Bearer. Returns today's estimated Nisab from the latest market prices.

Query: `currency` (optional, 3-letter code). Defaults to the user's `displayCurrency`.

Response `200`

```json
{
  "currency": "NGN",
  "ruleSetVersion": "2026.12-v1",
  "threshold": { "amount": 107100000, "currency": "NGN" },
  "applied": "silver",
  "basis": "lower",
  "gold": {
    "grams": 85,
    "pricePerGram": { "amount": 16500000, "currency": "NGN" },
    "value": { "amount": 1402500000, "currency": "NGN" }
  },
  "silver": {
    "grams": 595,
    "pricePerGram": { "amount": 180000, "currency": "NGN" },
    "value": { "amount": 107100000, "currency": "NGN" }
  },
  "harvestKg": 609.84,
  "livestockHead": { "camel": 5, "cattle": 30, "sheep_goat": 40 },
  "prices": { "asOf": "2026-12-10T08:00:00.000Z", "source": "LBMA via manual entry" }
}
```

Error `422`: `{ "error": "No gold and silver prices in GBP yet, so Nisab cannot be estimated." }`

### `GET /me/zakat/estimate`

Auth: Bearer. Works out Zakat on the user's current data and saves nothing.

Query: `asOf` (optional, `YYYY-MM-DD`). Defaults to today in Lagos time and can't be in the future.

Response `200`: a [calculation](#calculation-object).

Errors

- `400`: `{ "error": "asOf cannot be in the future" }`
- `422`: `{ "error": "No gold and silver prices in NGN yet, so Zakat cannot be calculated." }`, or a
  message saying an FX rate is missing for one of the user's currencies.

### `POST /me/zakat/calculations`

Auth: Bearer. Works out Zakat and saves the result to the user's history. A saved calculation
can never be changed afterwards.

Request (body optional)

```json
{ "asOf": "2026-12-10" }
```

Response `201`: a [calculation](#calculation-object). Errors are the same as for `/estimate`.

### `GET /me/zakat/calculations`

Auth: Bearer. Returns the user's saved calculations, newest first.

Response `200`

```json
{
  "calculations": [
    {
      "id": "a02fc33b-9b14-4f85-a0ad-7aa308f81849",
      "asOf": "2026-12-10",
      "status": "due",
      "totalDue": { "amount": 52875000, "currency": "NGN" },
      "ruleSetVersion": "2026.12-v1",
      "pendingRules": ["debtDeduction"],
      "createdAt": "2026-12-10T14:50:17.402Z"
    }
  ]
}
```

### `GET /me/zakat/calculations/:calculationId`

Auth: Bearer. Response `200`: the saved [calculation](#calculation-object), exactly as it was
when it was saved. Its keys may come back in a different order. Error `404`:
`{ "error": "Calculation not found" }`

### Calculation object

- `status`: `not_eligible` (below Nisab), `hawl_in_progress` (at or above Nisab, but the lunar year
  isn't complete), or `due`.
- `pool.lines[].group`: `money`, `investments`, `business`, `receivables`, or `null` when the
  asset isn't part of the shared pool.
- `pendingRules`: rules the result relied on that are still awaiting Shariah Board confirmation.
- `livestock`, `harvests`, `windfalls`: Zakat on those assets is worked out separately from the
  shared pool. Livestock and crops are due in kind, so they aren't counted in `totalDueInMoney`.

```json
{
  "id": "a02fc33b-9b14-4f85-a0ad-7aa308f81849",
  "createdAt": "2026-12-10T14:50:17.402Z",
  "userId": "466c2ec0-54b0-4ba5-b71b-6a5ad9298a14",
  "asOf": "2026-12-10",
  "baseCurrency": "NGN",
  "ruleSetVersion": "2026.12-v1",
  "status": "due",
  "hawl": {
    "start": "2025-03-01",
    "end": "2026-02-18",
    "startHijri": "1 Ramadan 1446 AH",
    "endHijri": "1 Ramadan 1447 AH",
    "complete": true,
    "daysRemaining": 0,
    "progress": 1
  },
  "nisab": {
    "gold": { "amount": 1402500000, "currency": "NGN" },
    "silver": { "amount": 107100000, "currency": "NGN" },
    "basis": "lower",
    "applied": "silver",
    "threshold": { "amount": 107100000, "currency": "NGN" }
  },
  "pool": {
    "lines": [
      {
        "assetId": "b51f713a-48c1-4557-b0a8-170c360d2483",
        "category": "monetary",
        "label": "GTBank savings",
        "group": "money",
        "value": { "amount": 300000000, "currency": "NGN" },
        "included": true,
        "ruleStatus": "confirmed"
      },
      {
        "assetId": "39ad61ca-ef42-426e-b811-6328c19366d4",
        "category": "gold_silver",
        "label": "Gold jewellery",
        "group": "money",
        "value": { "amount": 1815000000, "currency": "NGN" },
        "included": true,
        "ruleStatus": "confirmed",
        "reason": "110 g of pure gold at today's price"
      }
    ],
    "gross": { "amount": 2115000000, "currency": "NGN" },
    "liabilities": [
      {
        "liabilityId": "6643fda5-8e3b-4b8b-a4fc-b5de9902a882",
        "label": "Loan from brother",
        "amount": { "amount": 30000000, "currency": "NGN" },
        "deducted": { "amount": 0, "currency": "NGN" },
        "reason": "Recorded but not deducted: this rule awaits Shariah Board confirmation"
      }
    ],
    "deducted": { "amount": 0, "currency": "NGN" },
    "net": { "amount": 2115000000, "currency": "NGN" },
    "meetsNisab": true,
    "rate": 0.025,
    "groups": [
      {
        "group": "money",
        "total": { "amount": 2115000000, "currency": "NGN" },
        "zakat": { "amount": 52875000, "currency": "NGN" }
      }
    ],
    "estimated": { "amount": 52875000, "currency": "NGN" },
    "due": { "amount": 52875000, "currency": "NGN" }
  },
  "livestock": [],
  "harvests": [],
  "windfalls": [],
  "totalDueInMoney": { "amount": 52875000, "currency": "NGN" },
  "pendingRules": ["debtDeduction"],
  "inputs": {
    "hawlStartDate": "2025-03-01",
    "assets": [
      {
        "amount": { "amount": 300000000, "currency": "NGN" },
        "source": "manual",
        "holdingType": "bank_account",
        "id": "b51f713a-48c1-4557-b0a8-170c360d2483",
        "label": "GTBank savings",
        "category": "monetary"
      },
      {
        "karat": 22,
        "metal": "gold",
        "weightGrams": 120,
        "id": "39ad61ca-ef42-426e-b811-6328c19366d4",
        "label": "Gold jewellery",
        "category": "gold_silver"
      }
    ],
    "liabilities": [
      {
        "id": "6643fda5-8e3b-4b8b-a4fc-b5de9902a882",
        "label": "Loan from brother",
        "type": "family_debt",
        "amount": { "amount": 30000000, "currency": "NGN" }
      }
    ],
    "market": {
      "asOf": "2026-12-10T08:00:00.000Z",
      "baseCurrency": "NGN",
      "goldPricePerGram": { "amount": 16500000, "currency": "NGN" },
      "silverPricePerGram": { "amount": 180000, "currency": "NGN" },
      "fxRates": { "USD": 1550 }
    }
  }
}
```

---

## Admin

Every route here needs the `X-Admin-Key` header. Without it the response is
`403 { "error": "Admin key required" }`.

### `POST /admin/market-prices`

Records new gold, silver and FX prices. From then on, calculations in that currency use the latest
prices by `asOf`.

| Field                | Type                           | Notes                                                                                                             |
| -------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `baseCurrency`       | 3-letter code                  |                                                                                                                   |
| `goldPricePerGram`   | positive integer               | Price of 1 g of pure (24k) gold, in minor units                                                                   |
| `silverPricePerGram` | positive integer               | Price of 1 g of pure silver, in minor units                                                                       |
| `fxRates`            | `{ "<code>": number }`         | Units of the base currency that 1 unit of each other currency buys. Leave the base currency out. Defaults to `{}` |
| `asOf`               | ISO 8601 timestamp with offset | When the prices were taken                                                                                        |
| `source`             | string, 1–200 characters       |                                                                                                                   |

Request

```json
{
  "baseCurrency": "NGN",
  "goldPricePerGram": 16500000,
  "silverPricePerGram": 180000,
  "fxRates": { "USD": 1550 },
  "asOf": "2026-12-10T08:00:00Z",
  "source": "LBMA via manual entry"
}
```

Response `201`

```json
{
  "id": "f1fc6ab1-2243-4867-882a-42881b37f810",
  "asOf": "2026-12-10T08:00:00.000Z",
  "baseCurrency": "NGN",
  "goldPricePerGram": { "amount": 16500000, "currency": "NGN" },
  "silverPricePerGram": { "amount": 180000, "currency": "NGN" },
  "fxRates": { "USD": 1550 },
  "source": "LBMA via manual entry",
  "createdAt": "2026-12-10T14:50:17.308Z"
}
```

### `GET /admin/market-prices/:currency/latest`

Response `200`: the same shape as the `POST` response. Error `404`:
`{ "error": "Market prices not found" }`
