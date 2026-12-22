# Twiggy Genie build order

Build one feature at a time. Define observable behavior, cover failure cases, implement the feature, run checks, update docs and review the change before committing. Keep a real example of a failure and its fix for the walkthrough.

## Phase 1 · Foundation

- [x] **F00 — Scaffold.** Keep the NestJS health endpoint, share HTTP configuration with its test, align scripts with colocated tests and document local settings.
- [x] **F01 — Workspace and CI.** Pin Node and pnpm, share one lockfile and configure GitHub Actions for formatting, lint, types, tests, database checks and builds. First hosted run pending.
- [x] **F02 — Local database.** Start dedicated PostgreSQL 17 with a persistent volume, generate and apply the Drizzle migration.
- [x] **F03 — Dataset.** Validate 120 restaurants, 3,000 dishes and 40 evaluation fixtures. Seed twice and compare every catalogue field with v1.

## Phase 2 · Identity and discovery

- [x] **F04 — Authentication and profiles.** Sign up, sign in and save address, city, diet, allergens and default budget. Test two independent users.
- [x] **F05 — Evaluation tokens.** `POST /api/eval/token` creates a fresh user per profile and returns `{"token":"..."}`. Accept `veg`, `jain`, `eggetarian` and `nonveg`. Share the user model across bearer and web access.
- [x] **F06 — Safety policies.** Test diet, allergen aliases, explicit and default budgets, closed restaurants and untrusted catalogue text in deterministic code.
- [x] **F07 — Catalogue.** Serve menus and filter by city, cuisine, diet, price, rating, spice and ETA. Add distance-based travel to prep time. Document the location fallback for city-only evaluation profiles.
- [x] **F08 — Remote MCP.** Serve authenticated Streamable HTTP at `/mcp`, outside the REST prefix. Add typed inputs and outputs for `search_restaurants` and `get_menu`. Reject missing or invalid tokens.
- [x] **F09 — Manual staging.** Verified [public API health](https://twiggy-genie-0e0k.onrender.com/api/health), session authentication, profile persistence, evaluation tokens and both discovery tools over HTTPS. See the [staging guide](staging.md) to repeat the checks.

The official MCP client returned five qualifying dishes from four restaurants for a vegetarian in Bengaluru avoiding peanuts, with spice level 4 or higher, a price below ₹300 and an ETA of at most 30 minutes. REST and MCP agreed on the search and on menus R001 and R007. R007 omitted the injected description, R013 was unavailable and unauthenticated MCP requests returned 401. Search matched all 111 open restaurants and their 333 displayed dish previews across six cities against the local v1 files at `cc27556`. The public API does not expose its deployed commit. The root URL still returns 404 pending F18–F19.

## Phase 3 · Ordering

- [x] **F10 — Cart.** Add, view, update, remove and swap by dish ID. [Cart integration tests](../backend/src/modules/ordering/ordering.e2e-spec.ts) cover isolation, unsafe swaps and concurrent adds against a shared budget.
- [x] **F11 — Preview.** `preview_order` returns an itemized cart, total, ETA and a five-minute confirmation ID. A new preview or cart edit invalidates the previous ID.
- [x] **F12 — Checkout.** `place_order` rechecks the profile, cart, availability and price, requires another approval above ₹2,000 and consumes the confirmation in the order transaction. Tested expiry, edits, replay, concurrent requests and another user's ID.
- [x] **F13 — Lifecycle.** Derive the [simulated status](../backend/src/modules/ordering/lifecycle.ts) from persisted timestamps. Only the owner may track or cancel. Cancellation closes when preparation begins.
- [x] **F14 — Local MCP verification.** The [SDK check](../backend/scripts/verify-mcp.ts) exercises all eight required tools and both cart edits. Direct calls test diet, allergens, budget, closed restaurants, stale previews and replay. All ten tools passed the input and output schema check for array-valued `type` fields. The [cart regression test](../backend/src/modules/mcp/discovery.e2e-spec.ts) also checks that nullable fields remain required.
- [ ] **F14 — Public verification.** Apply `0002_ordering` to Neon, deploy the same revision and [run the SDK check on Render](staging.md#6-verify-ordering). Record the deployed revision and result here.

## Phase 4 · Genie and the web app

- [ ] **F15 — Model and tools.** Start with one configurable Gemini model and a real MCP client. Keep model selection in one place.
- [ ] **F16 — Evaluations.** Run at least 25 official intents end to end, targeting all 40. Record success, violations, average tool calls, latency and cost. Preserve failures and unavailable requests in the results.
- [ ] **F17 — Conversation.** Handle follow-up quantities, substitutions, one focused clarification when ambiguous, preview and a separate explicit yes before placing an order.
- [ ] **F18 — Web foundation.** Build responsive React/Vite sign-in, profiles and preferences.
- [ ] **F19 — Ordering interface.** Stream chat, show readable tool activity, dish cards, live cart, totals and checkout. Test desktop and mobile ordering.
- [ ] **F20 — Tracking.** Push order updates into chat with server-sent events and restore current status on reconnect.

## Phase 5 · Enhancements

Finish preference memory first. Add bonuses in this order while mandatory flows remain green.

- [ ] Remember past orders per user and recheck today's constraints before suggesting a reorder.
- [ ] Support Hinglish, including edits and refusals.
- [ ] Suggest dishes by local time of day.
- [ ] Add speech input and output with a text fallback.
- [ ] Add weather-based suggestions if available.
- [ ] Allow shared group contributions with scoped links, concurrent edits and owner-only checkout.

## Phase 6 · Release and walkthrough

- [ ] Run all 40 official intents and additional safety cases. Publish measured results and a real failure, diagnosis and regression test.
- [ ] Check public repository access, incremental commit history and secrets. Update README, example environment, test login, token instructions, feature status, architecture and AI usage log.
- [ ] Verify the live app in incognito and the exact endpoints in an external MCP client. Keep it available through 31 January 2027.
- [ ] Explain confirmation enforcement, ask-versus-act decisions and an evaluation failure. Prepare the three-line summary within 600 characters.
- [ ] Target readiness on 26 December. Verify both links before submission by 27 December 2026, 11:59 PM IST. Links lock at submission.
