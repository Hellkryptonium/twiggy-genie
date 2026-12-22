# Twiggy Genie

Food ordering through MCP-compatible assistants and a dedicated web agent for India AI Open 2026.

**Implemented locally through F08.** NestJS serves authentication, profiles, catalogue search and two MCP tools backed by PostgreSQL. [Staging is manual](docs/staging.md). Carts, orders, Genie, the web UI and agent evaluations are planned.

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

## Project notes

- [Build order and feature status](docs/build-order.md)
- [Architecture, data model and trade-offs](ARCHITECTURE.md)
- [AI usage log](docs/ai-usage.md)
- [Original dataset notes](twiggy_genie_v1/README.md)
