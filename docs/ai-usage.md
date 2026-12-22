# AI usage log

## What I built and how I used AI

I started with a NestJS health endpoint and two tests in `1251d28`. I wanted to build one feature at a time and be able to test the ordering rules before spending model calls. I chose local PostgreSQL in Docker for development, Neon for staging and Render for the app. I used ChatGPT to compare approaches and Codex to implement features, write tests and run local checks. The [architecture notes](../ARCHITECTURE.md#decisions-behind-the-build) explain the trade-offs.

### A failure I investigated in MCP Inspector

I could call Twiggy from PowerShell, but Inspector showed a 404 for `/register`. I shared the request history with Codex. Reading it from the first request showed that `POST /mcp` had already returned 401. Inspector then tried OAuth discovery and registration. The competition client uses a bearer token, so I tested Inspector with an explicit `Authorization` header and confirmed that it connected locally.

That distinction matters for the next tools. I can test the server with the [SDK integration suite](../backend/src/modules/mcp/discovery.e2e-spec.ts) and separately check the client configuration with [Inspector](../README.md#try-discovery).

## Foundation

| Tool    | Work                                                                                                                                    | Verification                                                                                                              |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| ChatGPT | Compared stack options and proposed a build sequence against the competition brief.                                                     | Compared the proposal with the health scaffold and supplied v1 files. Kept NestJS and a single PostgreSQL database.       |
| Codex   | Adapted the scaffold, workspace scripts, Docker Compose setup, GitHub Actions workflow and documentation.                               | Checked local frozen installation, types, lint, tests and builds. Hosted CI still needs a push or pull request.           |
| Codex   | Wrote the Drizzle schema, dataset validation, transactional seed, comparison script and tests. Drizzle Kit generated the SQL migration. | Applied the migration to PostgreSQL 17, seeded twice and compared all fields with the JSON. Validated 40 intent fixtures. |

The first validation run rejected the extra budget in intent 5. The profile now accepts an optional positive budget and a test checks the ₹400 value. The JSON also contains 430 zero-spice dishes, so the schema accepts 0–5.

The application made no model calls. Fixture validation does not measure agent performance.

## Identity and discovery

Codex implemented the Better Auth integration, profile and bearer-token endpoints, catalogue policies, REST routes, MCP tools, tests and documentation. Drizzle Kit generated the identity migration. No LLM is involved in discovery.

- Tested signup, logout, wrong-password rejection, login, profile ownership, token rotation and expiration against local PostgreSQL.
- Used the official MCP SDK client to discover schemas, call both tools concurrently for different profiles and compare the R007 menu with REST. The injected description was absent.
- Checked the four diets, allergen aliases, stricter request limits, closed restaurants and ETA calculation. Tests also cover a profile budget change while a token remains valid.
- These checks ran locally before deployment.

## Staging preparation

I asked how to move each schema change from Docker to Neon and keep the deployed app on the same revision. Codex proposed a [release procedure](staging.md), implemented the staging commands and ran setup twice on temporary local PostgreSQL. All 3,000 dish row versions stayed unchanged on the second run.

## Public verification

I set up Neon and deployed the backend on Render. Codex then tested the public HTTPS endpoints using synthetic profiles, cookie-based sessions and the official MCP SDK client. The [F09 results](build-order.md#phase-2--identity-and-discovery) cover discovery and access checks.

## Ordering

I asked for cart edits, preview, checkout and tracking in separate steps, with tests at each step. Codex implemented the PostgreSQL tables, shared REST and MCP services, simulator, tests and release instructions. Drizzle Kit generated migration 0002. The [architecture notes](../ARCHITECTURE.md#phase-3--ordering) cover the single-restaurant assumption, transaction boundaries and approval flow.

The first tracking tests returned HTTP 500. The raw database clock query returned text and the code called `getTime()` on it. Codex converted the value to a date and reran the lifecycle and cancellation tests. A separate rehearsal used a temporary local database and the compiled server. It rejected price and availability changes after preview, then preserved an order's original total after a menu change and server restart.

The official SDK exercised the full ordering flow locally. Phase 3 deployment and public verification are pending. No language model participates in these checks.

### MCP schema portability

I tried several local flows and reported Inspector's three warnings on `place_order`. I asked for a shared fix and regression coverage across all tools. Codex reproduced the schema issue with the SDK and found that a plain Zod union still emitted `type: ["string", "null"]`. Codex added descriptions to the string branches in the shared cart schema and extended the [SDK check](../backend/scripts/verify-mcp.ts). The two focused tests failed before the fix and passed afterward.

Codex ran 33 unit tests and 21 end-to-end tests locally. All passed. The first compiled-server check returned HTTP 500 during test profile creation in the sandbox. The same check with local database access passed the ordering flow and verified all 24 occurrences of the three fields across eight tool schemas. A fresh Inspector run is still pending.
