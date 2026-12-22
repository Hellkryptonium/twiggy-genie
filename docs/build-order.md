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
- [ ] **F09 — Manual staging.** Follow the [staging guide](staging.md) to provision Neon, apply migrations, verify the catalogue and deploy Render. Local discovery passed in Inspector and with the SDK client. Repeat token issuance and both tool calls against the public URL before marking this complete.

## Phase 3 · Ordering

- [ ] **F10 — Cart.** Implement `add_to_cart`, `view_cart`, quantity changes, removals and replacements. Check constraints on every mutation and isolate carts by user.
- [ ] **F11 — Preview.** `preview_order` returns items, total, ETA and an expiring confirmation ID tied to the user and cart.
- [ ] **F12 — Checkout.** `place_order` rechecks the profile, cart, availability and price, requires another approval above ₹2,000 and consumes the confirmation in the order transaction. Test expiry, edits, replay, concurrent requests and another user's ID.
- [ ] **F13 — Lifecycle.** Simulate PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED across restarts. Implement `track_order` and `cancel_order` with ownership and state checks.
- [ ] **F14 — MCP verification.** Test all eight required tools on the deployed endpoint. Include direct attempts to bypass policies without Genie.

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
