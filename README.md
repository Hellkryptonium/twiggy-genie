# Twiggy Genie

**Order food in chat or through an MCP assistant.** Both use the same menus, cart and checkout rules. Built for the India AI Open, Round 2 · AI Engineer.

[Open Twiggy Genie](https://twiggy-genie.me/) · [Try an order](#try-an-order) · [Connect an MCP client](#connect-an-mcp-client) · [Run locally](#run-locally) · [Evaluation results](#evaluation-results) · [Architecture](ARCHITECTURE.md) · [Production](#how-id-run-this-in-production) · [AI usage](docs/ai-usage.md)

[![Twiggy Genie in Chrome with a Bengaluru vegetarian profile, a ₹600 budget, a peanut exclusion and three starter suggestions](docs/screenshots/welcome.png)](https://twiggy-genie.me/)

The [supplied catalogue](twiggy_genie_v1/README.md) has **120 restaurants and 3,000 dishes across six cities**. Delivery is simulated. There is no payment or real delivery.

> **Live checks** — The [public app](https://twiggy-genie.me/) and [health endpoint](https://twiggy-genie.me/api/health) responded on the custom domain. The SDK check exercised all ten MCP tools and cancelled a simulated order. The screenshots are from the local build. See the [deployment checks](docs/staging.md#25-b4-weather) for the weather follow-up.

## Try an order

Choose **Try demo** on [twiggy-genie.me](https://twiggy-genie.me/) to start without a login. The demo uses a Bengaluru vegetarian profile with a ₹600 budget and peanuts excluded. Each demo has its own chat, cart and orders. For a returning shopper, [create an account](https://twiggy-genie.me/signup) with test details and save the same preferences.

1. Send **Find a dosa**. In the [local results](docs/screenshots/suggestions.png), two listings tied at 4.8. The second option cost ₹272 and had a 17-minute ETA.
2. Send **Second one**. Check the restaurant, quantity and price in the [cart preview](docs/screenshots/checkout.png). The demo has ₹328 left. Try **Make it two** for a fresh review at ₹544.
3. Type **yes** or choose **Place order** on the current preview. **Decline** keeps the cart. After approval, the chat follows the order from placement to delivery.

<p align="center">
  <a href="docs/screenshots/mobile-review.png"><img src="docs/screenshots/mobile-review.png" width="290" alt="Mobile checkout with the four MCP actions, a ₹272 total and explicit approval buttons"></a>
  &nbsp;&nbsp;
  <a href="docs/screenshots/mobile-tracking.png"><img src="docs/screenshots/mobile-tracking.png" width="290" alt="After yes, the order is placed and live simulated delivery starts"></a>
</p>

The mobile views show one portion in a local Chrome viewport. **New chat** starts another request and keeps the transcript. **Clear chat** asks before deleting messages. Both leave the cart and receipts intact and require a fresh checkout review.

## Connect an MCP client

Use **Streamable HTTP** at `https://twiggy-genie.me/mcp`. The bearer token belongs to one fresh evaluation profile. A browser login is separate.

Run this in PowerShell. For local testing, change `$base` to `http://localhost:3000`.

```powershell
$base = 'https://twiggy-genie.me'
$profile = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$login = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $profile
"Bearer $($login.token)" | Set-Clipboard
```

`POST /api/eval/token` returns `{"token":"..."}`. The token expires after 24 hours. Supported diets are `veg`, `jain`, `eggetarian` and `nonveg`. The evaluation budget defaults to ₹1,000 when omitted.

In **MCP Inspector**, set the URL above and paste the copied value into the **Authorization** custom header. Leave OAuth settings empty, connect and list tools. Keep the token out of screenshots and logs. [Inspector troubleshooting and REST examples](docs/guide.md#try-discovery)

| Tool                 | Example arguments                                       |
| -------------------- | ------------------------------------------------------- |
| `search_restaurants` | `{"query":"dosa","max_price":350,"max_eta_minutes":40}` |
| `get_menu`           | `{"restaurant_id":"R001"}`                              |
| `add_to_cart`        | `{"dish_id":"D0001","quantity":1}`                      |
| `view_cart`          | `{}`                                                    |
| `preview_order`      | `{}`                                                    |
| `place_order`        | `{"confirmation_id":"<from preview_order>"}`            |
| `track_order`        | `{"order_id":"<from place_order>"}`                     |
| `cancel_order`       | `{"order_id":"<from place_order>"}`                     |

The two additional tools are [`update_cart_item` and `remove_from_cart`](docs/guide.md#try-an-order). A search is read-only. Supply any tighter order limits on the first cart edit or preview, for example `{"dish_id":"D0005","max_total":300}`. The [cart checks](ARCHITECTURE.md#carry-a-request-limit-through-checkout) then enforce that limit across connections.

**Stop at preview and ask for approval.** The confirmation expires in five minutes. Editing the cart or profile invalidates it. Above ₹2,000, wait for a second approval after `SECOND_CONFIRMATION_REQUIRED`, then call `place_order` again with the same ID and `confirm_high_value: true`. Cancel only on request, within the first 45 seconds. The [server](backend/src/modules/ordering/orders.service.ts) verifies the sequence. The external assistant must collect the shopper's consent.

## Feature status

| Area            | What to try                                                                                                                                                                                                                                         | Evidence                                                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| M1 · Accounts   | Sign up, save an address, choose a diet, set a budget and exclude allergens.                                                                                                                                                                        | [Profile and isolation tests](backend/src/modules/identity/identity.e2e-spec.ts)                                                         |
| M2 · Commerce   | Filter by price, cuisine, rating and ETA. Travel time depends on distance. Closed restaurants cannot accept an order.                                                                                                                               | [Catalogue rules](ARCHITECTURE.md#discovery-rules) · [Order simulator](ARCHITECTURE.md#restart-safe-simulation)                          |
| M3 · MCP        | Use a fresh token and inspect typed inputs and outputs.                                                                                                                                                                                             | [Tool definitions](backend/src/modules/mcp/mcp-server.factory.ts) · [SDK tests](backend/src/modules/mcp/discovery.e2e-spec.ts)           |
| M4 · Genie      | Try “Make it two” with two different cart lines. Genie asks which line to change.                                                                                                                                                                   | [Ask or act](ARCHITECTURE.md#from-a-request-to-a-cart) · [Follow-up tests](backend/src/modules/genie/follow-up.e2e-spec.ts)              |
| M5 · Guardrails | Try a forbidden dish by ID, a stale preview or an order over ₹2,000. Restaurant descriptions stay outside tool results.                                                                                                                             | [Checkout enforcement](ARCHITECTURE.md#why-checkout-requires-a-preview-id) · [Injection control](docs/evaluations.md#what-case-6-proves) |
| M6 · Evaluation | Replay all 40 supplied requests against a local database.                                                                                                                                                                                           | [Results](#evaluation-results) · [Runner](backend/scripts/eval.mjs)                                                                      |
| G1–G3           | Watch the [tool trace](docs/guide.md#try-streaming-chat), ask for [my usual from Royal Point](docs/guide.md#try-my-usual) and follow [live delivery](docs/guide.md#try-live-tracking).                                                              | [Streaming](ARCHITECTURE.md#streaming-chat) · [Order memory](ARCHITECTURE.md#my-usual) · [SSE](ARCHITECTURE.md#live-order-tracking)      |
| Bonus           | Try [Hinglish](docs/guide.md#try-hinglish), [voice in and out](docs/guide.md#try-voice-in-and-out), [group orders by link](docs/guide.md#try-shared-orders), [time of day](docs/guide.md#try-time-of-day) and [weather](docs/guide.md#try-weather). | [Local walkthrough](docs/phase-5-local.md) · [Build record](docs/build-order.md)                                                         |

## Evaluation results

The [latest full local M6 run](docs/eval-results-m6-recovery.jsonl) sent the original messages to the signed-in chat route with Gemini 3.5 Flash Lite configured. The evaluator keeps `expect` outside the model prompt. This run preceded the final recommendation and interface changes.

| Metric                           |                                  Observed |
| -------------------------------- | ----------------------------------------: |
| Original task checks passed      |                        **34 of 40 (85%)** |
| Additional verified recoveries   |                                         6 |
| Detected constraint violations   |                                         0 |
| Failed tool calls                |                                         0 |
| Mean MCP calls per request       |                                       1.6 |
| Mean chat latency                |                                    475 ms |
| Gemini calls and reported tokens |                   7 calls · 17,029 tokens |
| Estimated cost                   | Unknown · no verified rate for this model |

Four requests lacked eligible inventory, one named a missing restaurant and one asked for ten portions on ₹400. The [recovery checks](docs/evaluations.md#checkout-and-conversation-update) require evidence of the constraint, a relevant question and unchanged state. Those six stay outside the 34 passes. The separate [external MCP client](docs/evaluations.md#v1-dataset-and-mcp) passed 40 structured profile checks. The organiser's hidden tasks are unknown.

**One failure that changed the implementation.** “Same as yesterday, but nothing with peanuts” originally lost the peanut exclusion. I wanted a check that would still catch that mistake if the first few cards happened to be safe. The [replay](docs/evaluations.md#focused-checks) uses a profile with no saved allergy, checks the stored exclusion after reload, then explicitly asks for Lemon Rice. Genie explains the conflict and keeps it out of the cart.

## Run locally

Use [Node.js 24](.node-version), pnpm 10.28.2 and Docker Compose. From the repository root, copy [.env.example](.env.example) to `.env` once. Set `BETTER_AUTH_SECRET` to a fresh random value, for example the output of `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Set `GEMINI_API_KEY` for model-backed requests and live evaluations. The direct searches and MCP server work without a key.

```sh
pnpm install --frozen-lockfile
pnpm db:up
pnpm db:migrate
pnpm db:seed
pnpm db:verify
pnpm dev
```

Open [the web app](http://localhost:5173/) or [API health](http://localhost:3000/api/health). For a previously seeded database, apply migrations through [0006](database/migrations/0006_cart_limits.sql) and verify the catalogue. No reseed is needed. [Configuration and ports](docs/guide.md#configuration)

## Checks

- With the API running, `pnpm mcp:verify http://localhost:3000` exercises all ten tools with the official SDK. It creates and cancels a simulated order.
- Stop the dev watcher before `pnpm run eval --all`. The runner rebuilds the backend, uses local PostgreSQL and consumes live model quota. [Scoring and reproduction](docs/evaluations.md)
- See [tests and CI](docs/guide.md#checks), [local browser checks](docs/phase-5-local.md) and the [manual release procedure](docs/staging.md#5-release-a-schema-change).

## How I’d run this in production

I’d keep the same rule for a real order. Gemini can interpret “something cheaper”, but the server checks the cart and the shopper approves the final total.

- **Quote the full price.** I’d connect the restaurant and delivery systems for live stock, tax, fees and delivery time. If a ₹160 item has ₹30 in fees, it exceeds a ₹180 budget. A changed quote would need a fresh review.
- **Protect checkout.** I’d give each approved order an idempotency key shared with the payment and restaurant integrations. If a response goes missing, I’d check the payment and restaurant status before retrying. Failed fulfilment would trigger a void or refund.
- **Operate it safely.** I’d separate demo traffic from real customers, replace public evaluation tokens with scoped access and restrict access to addresses and order history. I’d alert on failed checkouts and mismatches between paid and accepted orders, using request IDs to investigate without logging chat text.

## Engineering notes

[Architecture and data model](ARCHITECTURE.md) · [Build history](docs/build-order.md) · [API and feature guide](docs/guide.md) · [AI usage log](docs/ai-usage.md) · [Original dataset](twiggy_genie_v1/README.md)
