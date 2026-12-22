# Twiggy Genie architecture

## Decisions behind the build

### Test the ordering rules before connecting a model

I wanted to be able to change the model later without rewriting how Twiggy decides what a user can eat. I started with two clients I could test directly, PowerShell and MCP Inspector. Both reach the same [catalogue service](backend/src/modules/catalogue/catalogue.service.ts). The server loads the current profile for every request. That costs a database lookup, but the next request picks up a budget change even when the bearer token stays the same.

The [profile test](backend/src/modules/identity/identity.e2e-spec.ts) makes this concrete. After a user lowers their budget to ₹100, the existing token returns no results for a minimum price of ₹101. A future model can suggest filters without getting authority to raise that limit.

### Keep the first deployment small

I picked a single NestJS backend and started locally with Docker. This lets me test a schema change and inspect the generated SQL before applying it to Neon. It also means the web app and MCP clients will share the same deployment. A release that changes a column has to work with the version of the app still serving requests. The [release procedure](docs/staging.md#5-release-a-schema-change) covers that transition.

## Implemented in Phase 1

```text
HTTP client ── GET /api/health ──> NestJS health module

v1 JSON ──> validation ──> transactional seed ──> PostgreSQL 17
                │                                      │
                └────────── full field comparison <────┘
```

The health endpoint reports process liveness. The database package owns the Drizzle schema, migrations and seed. The API and seed share the same database workspace package.

### Data model

| Source       | Identity                       | Fields and constraints                                                                                                                |
| ------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| restaurants  | Original text ID, e.g. `R001`  | Name, city, cuisine, description, coordinates, rating, opening hours, open flag and price band                                        |
| dishes       | Original text ID, e.g. `D0001` | Indexed restaurant foreign key, name, diet type, Jain flag, spice level, allergen array, integer rupee price, prep minutes and rating |
| intents.json | Numeric fixture ID             | Profile, request and expected outcome. These test fixtures stay outside the commerce tables.                                          |

One restaurant has many dishes. The v1 import validates 25 per restaurant across six cities. This count belongs to the fixture validator so later menus can change size. IDs distinguish the 3,000 dishes despite only 2,118 distinct restaurant/name combinations.

The loader validates the full input before writing. A transaction inserts or updates rows by ID, preserving unrelated rows. The verifier expects an exact v1 catalogue and flags extra rows. The CSV files are alternate representations of the JSON.

### Dataset details

- The import preserves all nine closed restaurants. Future cart and checkout operations must recheck `is_open`.
- The v1 README lists spice levels 1–5. The JSON includes 430 dishes at level 0. Validation and SQL accept 0–5.
- Allergen values are a fixed enum. Peanut and tree nut are distinct. A Jain-friendly dish must be vegetarian.
- Restaurant descriptions contain untrusted instructions. Retain them for data fidelity and omit them from model-facing tool results.
- The 40 evaluation cases include repeated requests with different profiles and expectations. Run each by ID. Intent 5 includes a budget.

## Phase 2 · Identity and discovery

```text
Web session ──> Better Auth ──> users ────────┐
Evaluation token ──> SHA-256 lookup ──────────┴──> profiles
                                                      │
GET /api/restaurants and its menu route ┐             │
POST /mcp ──> per-request MCP server ───┴──> CatalogueService
                                                      │
                                   Open menus in profile city
                                                      │
                                   Shared eligibility and ETA checks
```

Better Auth owns users, password accounts, sessions and verification records. A web account can own one profile. An evaluation call creates a fresh profile without a password account. The profile UUID is the commerce identity in both cases. Server-side authentication supplies this ID. Clients cannot choose it.

Each profile has at most one active MCP credential. The server returns 32 random bytes encoded as base64url once, stores the SHA-256 digest and enforces a 24-hour expiry. Issuing a new credential replaces the previous digest. Signing out ends the browser session. Independent MCP credentials remain valid until rotated or expired. Each authenticated request loads the current profile so a budget or diet change applies immediately.

The stateless MCP transport constructs both tools for one authenticated request and closes after the response. This keeps each caller's profile out of shared mutable state. POST carries JSON-RPC over Streamable HTTP. GET and DELETE return 405 because there is no persistent event stream or session.

### Discovery rules

- SQL limits the join to open restaurants in the profile city and omits descriptions. At most 500 v1 dishes remain per city. A common TypeScript policy filters both REST and MCP results.
- Vegetarian accepts only veg. Jain also requires the Jain flag. Eggetarian accepts veg and egg. Nonveg allows all three types. Additional restrictions intersect with the profile. Unknown allergens fail validation.
- A dish must fit both the profile budget and any requested maximum. Cart totals and the additional ₹2,000 approval belong to Phase 3.
- ETA is prep minutes plus rounded-up travel minutes at an assumed 25 km/h using Haversine distance. The preferred destination is the supplied coordinate pair. For city-only profiles or an address without coordinates, the fallback is the mean location of the city's v1 restaurants. Free text addresses are stored without geocoding.
- Rank restaurants by rating, travel time and ID. Rank dishes by rating, price and ID. Search returns up to three dishes per restaurant. The menu returns every eligible dish, including an empty list if none qualify.

## Environment boundaries

I use Docker for local development and a disposable PostgreSQL service in GitHub Actions. The [staging commands](docs/staging.md) use a separate direct Neon connection. That keeps test data and credentials out of the shared environment. The trade-off is a manual migration step before deploying a change that depends on a new schema.

## Planned application

```text
React/Vite ──> Genie ──> MCP client ──┐
External assistants ──────────────────┴──> /mcp ──┐
REST clients ────────────────────────────> /api ──┴──> NestJS commerce services
                                                            │
                                                  Policy checks and Drizzle
                                                            │
                                                       PostgreSQL
```

Use one deployable NestJS app and a single database. This keeps the web agent and independent clients on the same rules and makes checkout atomic. A single model factory leaves room to change providers. Use SQL filters for the small structured catalogue.

User identity must come from authentication. The server will enforce ownership, dietary limits and order confirmation independently of model output. Genie will wait for explicit user approval. An external MCP client is responsible for obtaining human consent before using a valid confirmation ID.

See the [build order](docs/build-order.md) for the feature sequence and checks.
