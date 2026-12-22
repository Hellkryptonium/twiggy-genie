# Twiggy Genie

Food ordering through MCP-compatible assistants and a dedicated web agent for India AI Open 2026.

**Phase 3 works locally.** All eight required MCP tools and two cart editing tools are available. Orders are simulated. No payment or delivery takes place. The web app, Genie and agent evaluations are planned.

**Staging was last verified through Phase 2.** Check the [live health endpoint](https://twiggy-genie-0e0k.onrender.com/api/health) or use `https://twiggy-genie-0e0k.onrender.com` as the base URL in [Try discovery](#try-discovery). The root URL returns 404 until the web app ships. [Ordering deployment and public verification](docs/staging.md#6-verify-ordering) are pending.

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

## Configuration

| Variable                                            | Local use                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `BETTER_AUTH_URL`                                   | API origin including scheme and port. Use `http://localhost:3000` locally.           |
| `BETTER_AUTH_SECRET`                                | Private random secret, at least 32 characters. Use a separate value per environment. |
| `PORT`                                              | HTTP port, default 3000                                                              |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Compose initialization for the dedicated local volume                                |
| `POSTGRES_PORT`                                     | Loopback-only database port, default 5432                                            |
| `DATABASE_URL`                                      | Drizzle migration, seed and verification connection. Match the Compose settings.     |

If 5432 is occupied, change both `POSTGRES_PORT` and the port in `DATABASE_URL`. Use example credentials only for local development. Shell environment values take precedence over `.env`. Verify the target before migrating or seeding.

`pnpm db:stop` stops PostgreSQL and retains its volume. Use `pnpm db:up` to resume. After schema changes, run `pnpm db:generate`, review the SQL and apply it with `pnpm db:migrate`.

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

With the local server running, use `pnpm mcp:verify http://localhost:3000` to exercise all ten tools via the official SDK. It checks every input and output schema for array-valued `type` fields, including nested cart items. This standalone check creates a fresh evaluation profile and a simulated order, then cancels it. The profile and cancelled order remain in the selected database.

To repeat the [schema check](ARCHITECTURE.md#why-the-cart-schema-uses-anyof) manually, reconnect Inspector and refresh the tool list. Open **Schema portability** on `view_cart` and `place_order`. Look for separate string and null branches under `anyOf` on `restaurant_id`, `restaurant_name` and each item's `restriction`. The **destructive** label on placement and cancellation is intentional.

## Project notes

- [Build order and feature status](docs/build-order.md)
- [Architecture, data model and trade-offs](ARCHITECTURE.md)
- [AI usage log](docs/ai-usage.md)
- [Original dataset notes](twiggy_genie_v1/README.md)
