# ghina

Node.js + TypeScript + Express API for Ghina: wealth, Zakat and Wasiyyah in the Stecs app.

## Getting started

Needs Node 20+ and Docker (or any Postgres 13+).

```bash
cp .env.example .env
npm install
npm run db:up        # Postgres on localhost:5433, with ghina and ghina_test databases
npm run db:migrate
npm run dev
```

Set `STECS_BACKEND_BASE_URL` (and `STECS_BACKEND_ACCESS_KEY`) in `.env` to the stecs-backend Ghina
should check tokens against; the server will not start without it.

The server runs on `http://localhost:3000`. Check it with `GET /health`.

## Scripts

| Script                | What it does                                  |
| --------------------- | --------------------------------------------- |
| `npm run dev`         | Start with live reload (tsx watch)            |
| `npm run build`       | Compile TypeScript to `dist/`                 |
| `npm start`           | Run the compiled server                       |
| `npm test`            | Run tests; API tests need `TEST_DATABASE_URL` |
| `npm run db:up`       | Start Postgres in Docker                      |
| `npm run db:generate` | Create a migration after changing the schema  |
| `npm run db:migrate`  | Apply migrations to `DATABASE_URL`            |
| `npm run lint`        | Lint with ESLint                              |
| `npm run format`      | Format with Prettier                          |
| `npm run typecheck`   | Type-check without emitting                   |

## Authentication

Ghina has no logins of its own. The app swaps the customer's Stecs token for a Ghina token,
then uses the Ghina token for everything else.

1. `POST /auth/token` with `{ "stecsToken": "<Stecs customer token>" }`.
   Ghina checks it with stecs-backend (`GET <STECS_BACKEND_BASE_URL>/api/utils/authenticate-user`,
   forwarding the token and sending `STECS_BACKEND_ACCESS_KEY` in the `Access` header), creates
   the Ghina user for that customer on first use or refreshes their email and name, and answers:

   ```json
   { "accessToken": "ghina_…", "tokenType": "Bearer", "expiresAt": "…", "user": { … } }
   ```

2. Send `Authorization: Bearer <accessToken>` on every `/me` request. Ghina checks it against its
   own database; stecs-backend is not called again.
3. When it expires (`GHINA_TOKEN_TTL_SECONDS`, default 3600), exchange a Stecs token again.
   `POST /auth/logout` with the Ghina token ends that session early.

Ghina keeps only a SHA-256 hash of each token, in `auth_sessions`.

| Result                                           | Ghina answers |
| ------------------------------------------------ | ------------- |
| `/auth/token`: `stecsToken` missing              | `400`         |
| `/auth/token`: Stecs rejects the token           | `401`         |
| `/auth/token`: stecs-backend unreachable or slow | `503`         |
| `/auth/token`: reply missing the customer id     | `502`         |
| `/me`: Ghina token missing, unknown or expired   | `401`         |

stecs-backend must return `data.id` (the customer id) alongside `status`, `email` and `name`.

## Data model

- **users**: one row per Stecs customer who uses Ghina, linked by `stecs_customer_id`, with
  their email and name from Stecs, country, display currency, other currencies and Hawl start
  date.
- **assets**: one row per asset. `category` is one of the 15 Zakat categories; the fields
  every asset has are columns, and the fields that differ by category are in `details`
  (JSONB), validated against that category's schema on every write.
- **liabilities**: debts the user owes, with the amount in minor units and a currency.
- **auth_sessions**: Ghina tokens, stored only as SHA-256 hashes.
- **market_prices**: gold, silver and FX prices per base currency; calculations use the latest.
- **zakat_calculations**: every saved calculation, with the engine's full result as a frozen
  snapshot. A database trigger refuses any update to these rows.

Money is always `{ "amount": <integer minor units>, "currency": "NGN" }`, so ₦2,500,000 is
`{ "amount": 250000000, "currency": "NGN" }`.

## API

All `/me` routes act on the signed-in customer and need a Ghina token (see above).

| Method | Path                                    | What it does                                      |
| ------ | --------------------------------------- | ------------------------------------------------- |
| POST   | `/auth/token`                           | Exchange a Stecs token for a Ghina token          |
| POST   | `/auth/logout`                          | End the session for the Ghina token sent          |
| GET    | `/me`                                   | The signed-in user                                |
| PATCH  | `/me`                                   | Update the profile, including `hawlStartDate`     |
| GET    | `/me/assets`                            | List the user's assets                            |
| POST   | `/me/assets`                            | Add an asset                                      |
| GET    | `/me/assets/:assetId`                   | Get an asset                                      |
| PATCH  | `/me/assets/:assetId`                   | Change some fields; `null` clears an optional one |
| DELETE | `/me/assets/:assetId`                   | Delete an asset                                   |
| …      | `/me/liabilities[/:id]`                 | The same five routes for liabilities              |
| GET    | `/me/zakat/nisab`                       | Today's estimated Nisab from the latest prices    |
| GET    | `/me/zakat/estimate`                    | Work out Zakat now, without saving                |
| POST   | `/me/zakat/calculations`                | Work out Zakat and save it to the history         |
| GET    | `/me/zakat/calculations`                | The user's saved calculations, newest first       |
| GET    | `/me/zakat/calculations/:id`            | One saved calculation in full                     |
| POST   | `/admin/market-prices`                  | Record gold, silver and FX prices (admin key)     |
| GET    | `/admin/market-prices/:currency/latest` | The prices calculations use now (admin key)       |

Example: add 120 g of 22k gold.

```bash
curl -X POST localhost:3000/me/assets -H "Authorization: Bearer $GHINA_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"category":"gold_silver","label":"Gold","metal":"gold","weightGrams":120,"karat":22}'
```

Validation errors return `400` with the failing field, e.g.
`{"error":"Validation failed","issues":[{"path":"amount.currency","message":"..."}]}`.

## Zakat calculations

`POST /me/zakat/calculations` (optional body `{ "asOf": "2026-12-09" }`, default today in Lagos,
never in the future) runs the Zakat engine on the user's stored assets with `includeInZakat`, their
debts, their `hawlStartDate`, and the latest market prices in their `displayCurrency`. It saves and
returns the engine's full result: status, Hawl and Nisab, every included and excluded line with its
reason, livestock, harvest and windfall results, `totalDueInMoney`, the pending Shariah rulings it
relied on, and a copy of every input and price. `GET /me/zakat/estimate?asOf=…` returns the same
without saving.

| Problem                                                       | Answer |
| ------------------------------------------------------------- | ------ |
| `asOf` in the future                                          | `400`  |
| No market prices in the user's currency                       | `422`  |
| An asset or debt in a currency the prices have no FX rate for | `422`  |

### Estimated Nisab

`GET /me/zakat/nisab` (optional `?currency=GBP`, default the user's display currency) gives
today's Nisab from the latest prices: the gold value (85 g) and silver value (595 g), which one
the shared pool uses under the rule set (`threshold`, `applied`, `basis`), the prices used, and
the thresholds that are not money (609.84 kg for crops; 5 camels, 30 cattle, 40 sheep or goats).
With the designs' prices it gives ₦1,071,000 (silver) against ₦10,200,000 (gold). It is an
estimate because prices move; every calculation records the exact Nisab it used. No prices in
that currency answers `422`.

### Market prices

There is no price feed yet. Record prices with the admin key from `GHINA_ADMIN_KEY` (admin routes
are off when it is empty). Amounts are minor units of the base currency.

```bash
curl -X POST localhost:3000/admin/market-prices -H "X-Admin-Key: $GHINA_ADMIN_KEY" \
  -H 'content-type: application/json' \
  -d '{"baseCurrency":"NGN","goldPricePerGram":12000000,"silverPricePerGram":180000,
       "fxRates":{"USD":1596,"GBP":2010},"asOf":"2026-12-10T09:00:00Z","source":"manual"}'
```

## Layout

```
src/
  app.ts            # builds the Express app (used by server and tests)
  server.ts         # starts the HTTP server, graceful shutdown
  config.ts         # env-based config
  db/               # Drizzle schema, client, migrations runner
  repositories/     # database access for users, sessions, assets, liabilities, prices,
                    # calculations
  services/         # runs the Zakat engine on a user's stored data
  routes/           # HTTP routes (health, /auth, /me, /me/zakat, /admin)
  middleware/       # Ghina token check, error responses
  stecs/            # stecs-backend client
  validation/       # Zod schemas for every asset category
  zakat/            # the Zakat engine: models, versioned rules, calculation
drizzle/            # generated SQL migrations
tests/              # Vitest tests (tests/api runs against Postgres)
```
