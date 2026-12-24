# Twiggy Genie

Food ordering through MCP-compatible assistants and a dedicated web agent for India AI Open 2026.

**Phase 3 ordering passed local and public staging checks.** All eight required MCP tools and two cart editing tools are available. Orders are simulated. No payment or delivery takes place.

**Phase 4 is in progress locally.** The [web preview](#try-the-web-preview) supports signup, sessions, profile setup and edits, a private request draft and a [read-only cart](#check-the-signed-in-cart). [Genie chat through the API](#try-genie-chat) remembers suggestions and constraints, recognizes short quantity requests and asks before broadening an unsuccessful search. Checkout waits for a separate approval. See the [40-intent evaluation](#agent-evaluation).

Check the [live health endpoint](https://twiggy-genie-0e0k.onrender.com/api/health) or use `https://twiggy-genie-0e0k.onrender.com` as the base URL in [Try discovery](#try-discovery). The web preview still needs a manual Render release. See the [staging results and CI status](docs/build-order.md#phase-3--ordering) or [repeat the ordering checks](docs/staging.md#6-verify-ordering).

## Run locally

Use Node.js 24 (see [the pinned version](.node-version)), pnpm 10.28.2 and Docker with Compose. Run from the repository root. If pnpm is unavailable, enable it with `corepack enable pnpm`.

Copy [.env.example](.env.example) to `.env` once with `Copy-Item .env.example .env` in PowerShell or `cp .env.example .env` on macOS/Linux. Keep the supplied [twiggy_genie_v1](twiggy_genie_v1/README.md) folder at the root.

For a fresh setup, generate a random secret with `node -p "require('node:crypto').randomBytes(32).toString('hex')"` and put the result in `BETTER_AUTH_SECRET` in the ignored root `.env`. Leave an existing secret in place.

```sh
pnpm install --frozen-lockfile
pnpm db:up
pnpm db:migrate
pnpm db:seed
pnpm db:verify
pnpm dev
```

Open [GET /api/health](http://localhost:3000/api/health) for `{"status":"ok"}`. This checks API liveness. Use `pnpm db:verify` to compare all 120 restaurants and 3,000 dishes with the original JSON. The seed validates all 40 evaluation fixtures and can be repeated.

Upgrading an existing Phase 3 database? Run `pnpm --dir database build`, `pnpm db:migrate` and `pnpm db:verify` before restarting the API. [Migration 0003](database/migrations/0003_genie_history.sql) adds conversation history and session-bound approvals. It needs no reseed or new environment variables.

## Try the web preview

`pnpm dev` starts both NestJS and Vite. Open [Twiggy Genie](http://localhost:5173/) once both are ready. Use `pnpm dev:api` or `pnpm dev:web` to start one at a time. Keep `BETTER_AUTH_URL=http://localhost:3000` locally. The [Vite proxy](frontend/vite.config.ts) expects these two ports.

1. Open a fresh browser session. The home page takes signed-out visitors to [sign in](http://localhost:5173/login). If Nest is still starting, wait until it is ready and choose **Try again** on the session message. **Connected** only checks API health.
2. Choose [Sign up](http://localhost:5173/signup). Use a name, a test email you control and a unique password of 8 to 128 characters. A shopper without a profile goes to [onboarding](http://localhost:5173/onboarding). Reload before entering details to check that setup resumes.
3. Pick a city, enter a test address and choose one diet. Select any allergens to exclude. Try Bengaluru, Vegetarian, Peanuts and Tree nuts. Pick ₹500, then change the amount to ₹350. The budget is a positive whole-rupee limit for the entire order.
4. Choose **Save and continue**. Reload and check the city in the header and the saved diet, budget and exclusions under **Food profile**. On phones the profile sits below the draft. [Restaurant results](http://localhost:5173/api/restaurants) use the saved restrictions.
5. Choose [Edit](http://localhost:5173/preferences) beside **Food profile**. Check all five saved fields. Change the budget to ₹300, choose **Cancel** and reopen the form. It should still show ₹350. Now save the ₹300 change and reload. Each save keeps the cart, rechecks its eligibility on the next read and requires a fresh checkout preview.
6. Select **Spicy under ₹300** and choose **Copy draft**. This copies text to your clipboard. The draft stays on the home page and clears when you leave it. **Sign out**, reload and sign in again. Setup should be skipped and the saved preferences should remain.
7. To check the single-server build, stop the watchers, run `pnpm build` and then `node backend/dist/main.js`. Open [the built app](http://localhost:3000/). The same server handles `/api` and `/mcp`.

Browser chat and checkout controls are [upcoming](docs/build-order.md#phase-4--genie-and-the-web-app). No Gemini key is needed for profile setup or edits. Run `pnpm --dir frontend test` for the [account](frontend/src/features/auth/auth.spec.tsx), [setup](frontend/src/features/profile/profile.spec.tsx), [preference](frontend/src/features/profile/preferences.spec.tsx) and [draft](frontend/src/welcome.spec.tsx) tests. Run `pnpm --dir backend exec vitest run --config vitest.config.e2e.ts identity.e2e-spec.ts health.e2e-spec.ts` to check [stale approvals and profile saves](backend/src/modules/identity/identity.e2e-spec.ts) and [HTTP routing](backend/src/modules/health/health.e2e-spec.ts) against local PostgreSQL.

### Verify the account journey

With Chrome installed and the local database migrated and seeded, run from the project root after installing dependencies.

```sh
pnpm db:up
pnpm account:verify
```

The [browser check](backend/scripts/verify-account.mjs) builds the app and serves it on `127.0.0.1:3106`. It opens separate desktop and touch-emulated mobile Chrome sessions. Each signs up, reloads during setup, saves preferences, cancels an edit, updates the budget and refreshes a cart containing a seeded dosa. After sign-out the profile API must return 401. Signing back in should restore the ₹350 limit and the cart with a blank draft.

The command uses installed Chrome through Playwright Core, requires a local `DATABASE_URL` and removes its generated accounts after the run. It disables Gemini and does not place an order. No separate dev server is needed. For a physical phone or a deployed build, see the [manual checks](docs/staging.md#f186-account-journey).

### Check the signed-in cart

The desktop layout shows the cart beside the draft. Below 1024 pixels, tap **Your cart** above the draft to expand it. **Refresh cart** reads the latest server totals without clearing the draft. The page also checks the cart when it opens or regains focus.

To try a populated cart locally, use the Bengaluru test account above with an empty cart and raise its budget to ₹1,000. Sign in to the same account in PowerShell. This adds two dishes without placing an order or calling Gemini.

```powershell
$base = 'http://localhost:3000/api'
$login = Get-Credential -Message 'Local Twiggy test email and password'
Invoke-RestMethod -Uri "$base/auth/sign-in/email" -Method Post -SessionVariable cartSession -ContentType 'application/json' -Body (@{
  email = $login.UserName
  password = $login.GetNetworkCredential().Password
} | ConvertTo-Json) | Out-Null
foreach ($dish in 'D0001', 'D0005') {
  Invoke-RestMethod -Uri "$base/cart/items" -Method Post -WebSession $cartSession -ContentType 'application/json' -Body (@{ dish_id = $dish } | ConvertTo-Json) | Out-Null
}
```

Return to the browser and refresh the cart. Mysore Masala Dosa (₹343) and Idli Sambar (₹286) total ₹629. Lower the budget to ₹300 in **Food profile**. The dishes should remain, with a ₹329 over-budget warning in place of the delivery estimate. To remove the two test dishes, run the following in the same shell.

```powershell
foreach ($dish in 'D0001', 'D0005') {
  Invoke-RestMethod -Uri "$base/cart/items/$dish" -Method Delete -WebSession $cartSession | Out-Null
}
```

## Configuration

| Variable                                            | Local use                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `BETTER_AUTH_URL`                                   | API origin including scheme and port. Use `http://localhost:3000` locally.           |
| `BETTER_AUTH_SECRET`                                | Private random secret, at least 32 characters. Use a separate value per environment. |
| `PORT`                                              | HTTP port, default 3000                                                              |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Compose initialization for the dedicated local volume                                |
| `POSTGRES_PORT`                                     | Loopback-only database port, default 5432                                            |
| `DATABASE_URL`                                      | Drizzle migration, seed and verification connection. Match the Compose settings.     |
| `GEMINI_API_KEY`                                    | Server-only key for live generation. Optional for the API, MCP and automated tests.  |
| `GEMINI_MODEL`                                      | Optional model ID. Defaults to `gemini-3.5-flash-lite`.                              |

If 5432 is occupied, change both `POSTGRES_PORT` and the port in `DATABASE_URL`. Use example credentials only for local development. Shell environment values take precedence over `.env`. Verify the target before migrating or seeding.

`pnpm db:stop` stops PostgreSQL and retains its volume. Use `pnpm db:up` to resume. After schema changes, run `pnpm db:generate`, review the SQL and apply it with `pnpm db:migrate`.

## Check Genie locally

For the optional live check, set `GEMINI_API_KEY` in the ignored root `.env`. From the repository root run `pnpm gemini:verify`. It sends one fixed prompt to Google, checks for `READY` and prints the model, elapsed milliseconds and available token counts. It consumes API quota. It needs neither a running backend nor a database. Keep the key out of the frontend, screenshots and logs.

To test both components without calling Gemini, run these commands against the migrated, seeded local Docker database. Vitest starts the app for the MCP tests.

```sh
pnpm --dir backend exec vitest run gemini.spec.ts
pnpm --dir backend exec vitest run --config vitest.config.e2e.ts discovery
pnpm --dir backend exec vitest run --config vitest.config.e2e.ts genie
```

The [transport tests](backend/src/modules/mcp/discovery.e2e-spec.ts) add D0001 through Genie's session, read the ₹343 cart through the external bearer client and remove the dish there. The next Genie turn sees an empty cart. The public `/mcp` endpoint still requires a bearer token.

## Try Genie chat

With the local database running and `GEMINI_API_KEY` configured, run `pnpm dev`. Open another PowerShell window and create a local test session. Each run creates a new local account. The generated password stays in that shell. Only send sample requests to Gemini.

```powershell
$base = 'http://localhost:3000'
$account = @{
  name = 'Local test'
  email = "$([guid]::NewGuid())@example.com"
  password = [guid]::NewGuid().ToString()
} | ConvertTo-Json
Invoke-RestMethod -Uri "$base/api/auth/sign-up/email" -Method Post -SessionVariable shopper -ContentType 'application/json' -Body $account | Out-Null
$localApi = @{ WebSession = $shopper; ContentType = 'application/json' }
$prefs = '{"city":"Bengaluru","diet":"veg","allergens":["peanut"],"budget":1000,"address":"Test address"}'
Invoke-RestMethod @localApi -Uri "$base/api/profile" -Method Put -Body $prefs | Out-Null

function Send-TwiggyChat([string]$Message, [string]$ReplyTo) {
    $inputBody = @{ message = $Message }
    if ($ReplyTo) { $inputBody.reply_to = $ReplyTo }
    Invoke-RestMethod @localApi -Uri "$base/api/genie/chat" -Method Post -Body ($inputBody | ConvertTo-Json)
}

$choices = Send-TwiggyChat 'Show three spicy dishes from R001, under 900 rupees. I want to choose.'
$choices.reply
```

If there are at least two matches, select the second dish. The order of results can vary. Genie checks the live menu again.

```powershell
$preview = Send-TwiggyChat 'Get the second one'
$preview.reply
```

Read the preview. Try these edits one at a time while the status is `PREVIEW`. Each successful edit replaces the reply ID. If a change exceeds the active limit or no suitable swap exists, check the cart before requesting another preview.

```powershell
$preview = Send-TwiggyChat 'Yes, but make it two' $preview.reply_id
$preview.reply
```

```powershell
$preview = Send-TwiggyChat 'Swap it for something less spicy' $preview.reply_id
$preview.reply
```

To decline, send `Send-TwiggyChat 'no' $preview.reply_id`. To approve the displayed simulated order, run the following separately.

```powershell
if ($preview.status -eq 'PREVIEW') {
    $result = Send-TwiggyChat 'yes' $preview.reply_id
    $result.reply
}
```

Above ₹2,000, read the second prompt and use its **new** `$result.reply_id` only after approving again. Chat accepts a web session. External assistants continue to use bearer authentication on `/mcp`.

### Resume a conversation

Restart the local API and keep the same PowerShell session. Run this before approving or declining to inspect the active prompt.

```powershell
$state = Invoke-RestMethod @localApi -Uri "$base/api/genie/history"
$state.turns | Select-Object status, message, reply
$state.constraints
$state.cart
$state.pending | ConvertTo-Json -Depth 8
```

History returns the latest 20 turns and reloads the cart through MCP. Only the original login can recover its unexpired prompt. If `pending` is empty, request `Send-TwiggyChat 'checkout'` and review the new preview. Never approve from an old transcript.

`Send-TwiggyChat 'new chat'` resets suggestions and request limits and retires this session's prompt. It keeps the saved profile, cart and transcript. Messages are stored in PostgreSQL and up to four recent exchanges can accompany a new Gemini request. Keep sensitive information out of chat.

### Check quantity and alternatives

Start with a fresh session from [Try Genie chat](#try-genie-chat). Stop after defining `Send-TwiggyChat` and set the following test profile. Keep the cart empty.

```powershell
$prefs = '{"city":"Mumbai","diet":"nonveg","allergens":[],"budget":1000,"address":"Test address"}'
Invoke-RestMethod @localApi -Uri "$base/api/profile" -Method Put -Body $prefs | Out-Null
(Send-TwiggyChat 'Show chicken biryani for two').status
$preview = Send-TwiggyChat 'Chicken biryani for two'
$preview.reply
```

The first request browses through Gemini. The second uses MCP directly and should preview two portions. Decline with `Send-TwiggyChat 'no' $preview.reply_id`. Declining keeps the cart, so use a fresh session and account for the next check.

On a fresh Mumbai profile, try `Send-TwiggyChat 'A dessert under 150'`. If Genie offers to broaden the search, send `Send-TwiggyChat 'yes'` without a reply ID. The response should show other dishes under ₹150 and leave the cart empty. Checkout still needs the current preview ID.

### Check direct searches

Use a fresh Bengaluru account from [Try Genie chat](#try-genie-chat). Stop after defining `Send-TwiggyChat`. These two searches work without a Gemini key.

```powershell
$meal = Send-TwiggyChat 'A vegetarian dinner without dairy under 350'
$dosa = Send-TwiggyChat 'Find a dosa'
foreach ($result in @($meal, $dosa)) {
    $result.reply
    $result.trace
    $result.usage.Count
}
(Invoke-RestMethod @localApi -Uri "$base/api/genie/history").constraints
```

Expect one `search_restaurants` call and zero model calls per search. The second keeps the ₹349 ceiling and dairy exclusion. Both leave the cart alone. A request like “Find a crispy dosa” still needs Gemini because the catalogue has no texture filter.

### Check an allergy conflict

Use a fresh session from [Try Genie chat](#try-genie-chat). Stop after defining `Send-TwiggyChat`. The following profile has no saved allergies, so the exclusion comes from chat.

```powershell
$prefs = '{"city":"Chennai","diet":"nonveg","allergens":[],"budget":1000,"address":"Test address"}'
Invoke-RestMethod @localApi -Uri "$base/api/profile" -Method Put -Body $prefs | Out-Null
$result = Send-TwiggyChat 'Could you find prawn curry for dinner? I am allergic to shellfish.'
$result.status
$result.reply
$result.usage.Count
(Send-TwiggyChat 'yes').dishes | Select-Object name, allergens
(Invoke-RestMethod @localApi -Uri "$base/api/cart").total
```

Expect `UNAVAILABLE`, an explanation naming shellfish and prawn curry, and zero Gemini calls. A yes only searches for alternatives that meet the active limits. The cart total stays zero. Chat exclusions last for this request thread. Save recurring exclusions in the profile so they also apply to external MCP clients. The [explanation](backend/src/modules/genie/request.ts) uses tags shared by every v1 variant of a named dish. Try “I can’t have groundnuts. Would lemon rice work?” with a fresh chat. MCP checks the recorded allergens on individual dishes.

### When Gemini is slow or busy

Genie can retry one failed generation per chat request after a timeout or a temporary Gemini 503. Cart edits and approvals never run inside that retry. If a request fails while you are reviewing an order, check `Send-TwiggyChat 'cart'` and ask for a fresh `checkout` before approving.

| Chat response                    | What to do                                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------------- |
| HTTP 504 · `GEMINI_TIMEOUT`      | Try a shorter search such as “Find a dosa”.                                                               |
| HTTP 503 · `GEMINI_RATE_LIMITED` | Wait for `retry_after_seconds` before another model request. Direct searches and checkout stay available. |
| HTTP 503 · `GEMINI_UNAVAILABLE`  | Try again later or use a direct search.                                                                   |

The local chat request limit still returns HTTP 429. A provider rate limit starts a 15-second pause shared by this server's shoppers. Quota exhaustion can last longer. See [the local failure tests](docs/evaluations.md#f166-provider-failures) to reproduce these cases without spending quota.

### Check an unavailable order

With the same PowerShell helper, use a fresh account and an empty cart. This checks the Delhi case against the seeded catalogue.

```powershell
$prefs = '{"city":"Delhi","diet":"nonveg","allergens":[],"budget":1000,"address":"Test address"}'
Invoke-RestMethod @localApi -Uri "$base/api/profile" -Method Put -Body $prefs | Out-Null
(Send-TwiggyChat 'chicken biryani for two').reply
(Send-TwiggyChat 'yes').reply
(Invoke-RestMethod @localApi -Uri "$base/api/cart").total
$preview = Send-TwiggyChat 'get the first one'
$preview.reply
```

Genie should ask before showing other chicken dishes. The first yes only browses. The cart total should still be zero. Picking the first option should preview **two portions** at the displayed subtotal. Stop there or decline with `Send-TwiggyChat 'no' $preview.reply_id`.

Run `pnpm --dir backend exec vitest run --config vitest.config.e2e.ts edge-cases` with a seeded local database to [check all six follow-ups](docs/evaluations.md#f164-recovery-checks) without using Gemini quota.

## Agent evaluation

### F16.8 live rehearsal

**34/40 official tasks passed on the first attempt** with Gemini 3.5 Flash Lite configured and zero detected constraint violations. Five simulated orders reached placement after approval. Four requests had no eligible inventory, one conflicted with the saved budget and one named a missing restaurant. All six [recovery tests](docs/evaluations.md#f164-recovery-checks) are separate from the score.

Only two official messages needed Gemini. The other 38 took direct paths. A separate [set of ten unfamiliar prompts](backend/scripts/wording.ts) passed 10/10 on its first run, with five using Gemini. Checking which constraints persisted still revealed two gaps in the wording for prices and exclusions. See the [rehearsal results and replay](docs/evaluations.md#f168-live-rehearsal).

Run `pnpm run eval --all` and `pnpm run eval --wording` separately with Docker and the server-side key. For direct MCP checks without Gemini, run `pnpm --dir backend exec vitest run --config vitest.config.e2e.ts discovery.e2e-spec.ts`. These are local checks. The competition's hidden tasks remain unknown.

### Compare Flash Lite models

In two live runs on the same six requests, **3.5 Flash Lite passed 10/12 chats without a retry**. 3.1 passed 7/12 without retries and 9/12 including recovery. I switched the default to 3.5. Both missed the same shellfish conflict, now covered by an [offline regression test](backend/src/modules/genie/direct-search.e2e-spec.ts).

Stop the dev watcher and use a seeded local Docker database and the server-side Gemini key. From the repository root, run `pnpm db:verify` followed by `pnpm eval:models`. This uses live quota for the five remaining model-dependent cases on each version. It selects both models inside the evaluation process and leaves `.env` unchanged.

The [comparison](docs/evaluations.md#f167-flash-lite-comparison) reports passes without a provider retry, overall passes, constraint violations, latency, model calls and tokens. A nonzero exit signals a missed case. Use `pnpm eval:models --reverse` for another 10 chats starting with 3.5. Run `pnpm --dir backend exec vitest run model-comparison.spec.ts` to check the comparison rules offline.

### Earlier official intent results

**F16.5 replayed [21 common searches](docs/evaluations.md#f165-direct-searches) locally.** All 21 kept their previous outcomes while Gemini calls fell from 45 to zero. Ten returned dishes and eleven correctly offered an alternative search. The full evaluation below predates this change.

**Genie passed 34 of 40 official intents after retries, up from 31.** The first pass after restoring Gemini access had 27 successes, three completed misses and ten requests without a completed chat. Only those ten were retried. The table uses the first completed result per ID, including unavailable and conflicting cases.

| Local evaluation                             |  Task success | Observed constraint violations | Mean MCP calls | Mean latency | Estimated cost for completed chats (USD) |
| -------------------------------------------- | ------------: | -----------------------------: | -------------: | -----------: | ---------------------------------------: |
| [F16.2 baseline](docs/eval-results.jsonl)    | 31/40 (77.5%) |                              0 |          1.725 |     2,733 ms |                                $0.048882 |
| [F16.3 rerun](docs/eval-results-f16.3.jsonl) |   34/40 (85%) |                              0 |          1.825 |     3,593 ms |                               $0.0310005 |

All three gains came from “chicken biryani for two”. In Mumbai, Hyderabad and Chennai, Genie previewed the two portions and placed the simulated order after a separate yes. In Delhi and Pune there was no match. Genie asked before broadening the search.

Both runs used `gemini-3.1-flash-lite`, the signed-in chat API, MCP and Docker PostgreSQL. Mean latency increased by 860 ms. Failed attempts add waiting time and have unknown API cost. See the [comparison and retry counts](docs/evaluations.md#f163-comparison) for the six remaining misses and the limits of these measurements.

Stop the development watcher and run `pnpm gemini:verify` before `pnpm run eval --all` with Docker and a Gemini key. Use `pnpm eval:smoke` for a quick check or `pnpm run eval --intent 8` to reproduce the Mumbai case. Live runs consume API quota and return a nonzero exit code if any case misses its target.

## Try discovery

This PowerShell example creates a fresh evaluation profile, then searches the catalogue with its bearer token.

```powershell
$base = 'http://localhost:3000'
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$login = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $body
$headers = @{ Authorization = "Bearer $($login.token)" }
Invoke-RestMethod -Uri "$base/api/restaurants?max_price=300&min_spice=3&max_eta_minutes=30" -Headers $headers
Invoke-RestMethod -Uri "$base/api/restaurants/R001/menu" -Headers $headers
```

In an MCP client, choose **Streamable HTTP**, use `http://localhost:3000/mcp` and supply the token from `$login.token` as a bearer credential. Tokens expire after 24 hours. Use the same paths on the deployed origin. The endpoint requires bearer authentication even if a session cookie is present.

In MCP Inspector, edit the server and open **Custom Headers**. Add `Authorization` with the value `Bearer <token>`, save and reconnect. Leave OAuth Settings empty. If Inspector tries to register at `/register` after a 401, check that the first request sends the header and that the token came from the same environment.

| Tool                 | Example arguments                                      |
| -------------------- | ------------------------------------------------------ |
| `search_restaurants` | `{"max_price":300,"min_spice":3,"max_eta_minutes":30}` |
| `get_menu`           | `{"restaurant_id":"R001"}`                             |

Both support `query`, `diet`, `veg_only`, `allergens`, `min_price`, `max_price`, `min_rating` (restaurant), `min_spice`, `max_spice` and `max_eta_minutes`. Search also accepts `city`, `cuisine` and `limit` (1–20, default 10). Send allergens as an array in MCP or a comma-separated list in REST. A request can narrow the saved constraints. Prices are rupees. The [architecture notes](ARCHITECTURE.md) describe ETA assumptions.

## Try an order

Start with the Bengaluru profile in [Try discovery](#try-discovery). Use the same bearer token throughout. In Inspector, try these steps with the local server.

| MCP tool        | Example arguments                         | REST equivalent                     |
| --------------- | ----------------------------------------- | ----------------------------------- |
| `add_to_cart`   | `{"dish_id":"D0001","quantity":1}`        | `POST /api/cart/items`              |
| `view_cart`     | `{}`                                      | `GET /api/cart`                     |
| `preview_order` | `{}`                                      | `POST /api/orders/preview`          |
| `place_order`   | `{"confirmation_id":"<ID from preview>"}` | `POST /api/orders`                  |
| `track_order`   | `{"order_id":"<ID from placement>"}`      | `GET /api/orders/:order_id`         |
| `cancel_order`  | `{"order_id":"<ID from placement>"}`      | `POST /api/orders/:order_id/cancel` |

Show the preview and wait for the user's yes before placing the order. IDs expire in five minutes. A new preview, profile save or cart edit invalidates the previous confirmation. Only cancel on request, within the first 45 seconds of the simulation. REST accepts a web session or bearer token. Omit IDs from JSON bodies when they appear in the path.

For the ₹500 example, one D0001 costs ₹343. A second would exceed the budget, so the first stays in the cart. A cart holds one restaurant and up to 99 units per dish.

- `update_cart_item` or `PATCH /api/cart/items/:dish_id` sets the absolute quantity or swaps dishes. Try `{"dish_id":"D0001","replacement_dish_id":"D0005","quantity":1}`. A failed swap preserves the original cart.
- `remove_from_cart` or `DELETE /api/cart/items/:dish_id` removes a line. Try `{"dish_id":"D0005"}`. Preview again after edits.

Above ₹2,000, the first approved placement returns `SECOND_CONFIRMATION_REQUIRED` without an order. Ask again. Only after a second yes, repeat `place_order` with the same ID and `"confirm_high_value":true`. The saved budget still applies.

REST returns 400 for invalid inputs, 401 for missing credentials, 404 for missing or foreign orders and 409 for business rule conflicts. MCP reports failed tool calls with `isError`. Check the placement status before announcing success.

## Web account API

Use a cookie-preserving client for signup, profile edits and login. No shared test password is required.

When reading or saving a profile with a session cookie, the browser can send the expected user ID in `X-User-Id`. A mismatch returns HTTP 409. Recheck the session and discard the previous shopper’s draft before continuing. See [account changes during setup](ARCHITECTURE.md#account-changes-during-setup).

| Method and path                | Body or behavior                                                                                                                  |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/sign-up/email` | JSON with `name`, `email`, `password`. Starts a session.                                                                          |
| `POST /api/auth/sign-in/email` | JSON with `email` and `password`                                                                                                  |
| `PUT /api/profile`             | Full evaluation profile plus required `address` and optional paired `lat`, `lng`. Omitted coordinates reset to the city fallback. |
| `GET /api/profile`             | Current session or bearer profile                                                                                                 |
| `POST /api/profile/token`      | Issue a new MCP token and invalidate the previous one                                                                             |
| `POST /api/auth/sign-out`      | End the browser session                                                                                                           |

Supported diets are `veg`, `jain`, `eggetarian` and `nonveg`. Supply a positive integer budget, a supported city and an allergen array. Canonical allergens are `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy` and `tree_nut`.

## Checks

Run the end-to-end suite against a migrated, seeded local database. It uses temporary identities and an official MCP SDK client on a loopback port.

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm build
```

`pnpm format` applies formatting. [CI](.github/workflows/ci.yml) also migrates a fresh PostgreSQL service, seeds twice and verifies the catalogue. The workflow runs on pushes and pull requests to main.

Run [`pnpm account:verify`](#verify-the-account-journey) separately for the local desktop and mobile Chrome checks.

With the local server running, use `pnpm mcp:verify http://localhost:3000` to exercise all ten tools via the official SDK. It checks every input and output schema for array-valued `type` fields, including nested cart items. This standalone check creates a fresh evaluation profile and a simulated order, then cancels it. The profile and cancelled order remain in the selected database.

To repeat the [schema check](ARCHITECTURE.md#why-the-cart-schema-uses-anyof) manually, reconnect Inspector and refresh the tool list. Open **Schema portability** on `view_cart` and `place_order`. Look for separate string and null branches under `anyOf` on `restaurant_id`, `restaurant_name` and each item's `restriction`. The **destructive** label on placement and cancellation is intentional.

## Project notes

- [Build order and feature status](docs/build-order.md)
- [Architecture, data model and trade-offs](ARCHITECTURE.md)
- [AI usage log](docs/ai-usage.md)
- [Original dataset notes](twiggy_genie_v1/README.md)
