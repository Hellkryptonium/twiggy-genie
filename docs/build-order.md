# Twiggy Genie build order

Build one feature at a time. Define observable behavior, cover failure cases, implement the feature, run checks, update docs and review the change before committing. Keep a real example of a failure and its fix for the walkthrough.

## Phase 1 · Foundation

- [x] **F00 — Scaffold.** Keep the NestJS health endpoint, share HTTP configuration with its test, align scripts with colocated tests and document local settings.
- [x] **F01 — Workspace and CI.** Pin Node and pnpm, share one lockfile and configure GitHub Actions for formatting, lint, types, tests, database checks and builds.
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
- [x] **F14 — Public verification.** The [SDK check on Render](staging.md#6-verify-ordering) passed all ten tools. The read-only Neon check matched every restaurant and dish against v1.
- [ ] **Release checks.** The [CI run for `fcd7aa9`](https://github.com/Hellkryptonium/twiggy-genie/actions/runs/51182934661) failed before the job started. Rerun CI and confirm the deployed SHA in Render. The public API does not report the revision.

REST and MCP returned the same cart after edits from either client. The Pune test used 20 units of D0558 for a ₹2,000 preview, then increased the quantity to 21. The old preview became invalid. At ₹2,100 the first approval returned `SECOND_CONFIRMATION_REQUIRED` without an order ID. The second approval placed the order. A cancellation through REST and a retry through MCP returned the same cancellation timestamp.

The Bengaluru test tracked a ₹343 order through all five stages. It reached `PREPARING` at the 47-second check and `DELIVERED` at 122 seconds. Both late cancellation attempts returned 409. A second profile received 404 on both tracking and cancellation.

## Phase 4 · Genie and the web app

- [x] **F15.1 — Gemini connectivity.** One [configurable model](../backend/src/modules/genie/gemini.ts), a bounded request and usage reporting. The local [opt-in check](../README.md#check-genie-locally) returned `READY`. Automated tests mock network calls.
- [x] **F15.2 — Authenticated MCP client.** [Genie](../backend/src/modules/genie/genie-tools.ts) opens an in-process client per turn with the signed-in profile. Local tests compared all ten tools, menus and carts with Streamable HTTP and checked isolation, logout and profile changes.
- [x] **F15.3 — Tool calling.** [Local chat](../README.md#try-genie-chat) discovers MCP tools, bounds model rounds and renders catalogue data. A real Gemini search returned three spicy vegetarian options under ₹300, all within 30 minutes.
- [x] **F15.4 — Safe ordering.** Cart edits lead to an itemized preview. [Session-bound approvals](../ARCHITECTURE.md#what-counts-as-approval) reject stale replies and require a new prompt above ₹2,000. Tested through local HTTP and MCP.
- [x] **F16.1 — Evaluation runner.** The [three-case smoke run](evaluations.md#first-local-comparison) improved from 1/3 to 3/3 after a clarification rule and a change to the ordering prompt.
- [x] **F17.1 — Conversation state.** [Migration 0003](../database/migrations/0003_genie_history.sql) stores profile history and session-bound approvals. The local [restart test](../backend/src/modules/genie/history.e2e-spec.ts) recovered suggestions, limits and the live MCP cart, and rejected approval from another login. Apply the migration before deploying.
- [x] **F17.2 — Follow-ups.** [Local tests](../backend/src/modules/genie/follow-up.e2e-spec.ts) cover selecting a suggestion, clarifying the target, changing quantities, swapping and removing dishes. Edits retire the old approval. The [live Gemini walkthrough](evaluations.md#local-follow-up-check) kept two portions through a milder swap.
- [x] **F16.2 — Full evaluations.** The [40-case baseline](evaluations.md#full-v1-results) includes 31 passes and zero detected constraint violations. The [failure review](evaluations.md#what-went-wrong) separates missed previews, unavailable dishes, irrelevant alternatives and conflicting fixtures.
- [x] **F16.3 — Ordering and alternatives.** [Focused HTTP tests](../backend/src/modules/genie/ordering-intent.e2e-spec.ts) cover two-portion previews, read-only browsing, a changed restaurant and permission to broaden a search. No change to the evaluator or checkout contract.
- [x] **F16.3 verification.** The [live comparison](evaluations.md#f163-comparison) improved from 31 to 34 passes across 40 completed chats with zero detected constraint violations. The first pass had 27 successes and ten missing responses. Provider timeouts remain a release risk.
- [x] **F16.4 — Recover from unavailable requests.** [Six local HTTP tests](../backend/src/modules/genie/edge-cases.e2e-spec.ts) cover quantity, restaurant, dish and price questions. [The unchanged evaluator](evaluations.md#f164-recovery-checks) still leaves those six outside the pass count. Both eligible dessert controls passed. All eight requests used zero Gemini calls.
- [x] **F16.5 — Reduce model calls.** The [same 21 searches](evaluations.md#f165-direct-searches) passed with 45 Gemini calls in F16.3 and zero in the local replay. [HTTP tests](../backend/src/modules/genie/direct-search.e2e-spec.ts) cover distinct meal suggestions, changed allergies and a separate selection before preview.
- [x] **F16.6 — Handle provider failures.** [Local failure tests](../backend/src/modules/genie/reliability.e2e-spec.ts) cover one retry per chat, the deadline, a shared 15-second pause and stale approvals. The [evaluator check](evaluations.md#f166-provider-failures) reported timeouts and rate limits separately with mocked Gemini responses.
- [x] **F16.7 — Compare models.** Across [two live runs](evaluations.md#f167-flash-lite-comparison), 3.5 Flash Lite passed 10/12 chats without retries and 3.1 passed 7/12 without retries. 3.5 is the rehearsal candidate. Both returned a generic clarification for the explicit shellfish conflict. The default is unchanged.
- [x] **F16.7.1 — Select 3.5 and explain allergy conflicts.** I switched to Gemini 3.5 Flash Lite after the comparison. The [shellfish regression](../backend/src/modules/genie/direct-search.e2e-spec.ts) now gets an explanation before any model call. [Three local checks](evaluations.md#f1671-model-switch-and-allergy-conflicts) passed with zero observed violations.
- [x] **F16.8 — Rehearse the live evaluation.** [Gemini 3.5 Flash Lite rehearsal](evaluations.md#f168-live-rehearsal) passed 34/40 on the first attempt with zero observed violations. Ten separate prompts passed before and after tightening two parsing rules. Explanations now use shared v1 tags. [Direct MCP tests](../backend/src/modules/mcp/discovery.e2e-spec.ts) cover all seven allergens, rejected edits and eight injected descriptions. Unseen phrasing and hidden tasks remain unverified.
- [x] **F18.1 — Web foundation.** [Café welcome screen](../README.md#try-the-web-preview), file-based React routes, editable drafts, API health and retry, and one production server. [Frontend tests](../frontend/src/welcome.spec.tsx) cover the draft and recovery. [HTTP tests](../backend/src/modules/health/health.e2e-spec.ts) keep page refreshes separate from API and MCP requests.
- [x] **F18.2 — Accounts and sessions.** [Signup and login](../README.md#try-the-web-preview) use Better Auth cookies and [TanStack Query](../frontend/src/features/auth/session.ts). Local Chrome checks covered refresh, sign-out, wrong passwords, duplicate signup and missing versus saved profiles. [Component tests](../frontend/src/features/auth/auth.spec.tsx) check draft isolation and retry behavior.
- [x] **F18.3 — Profile onboarding.** The [setup form](../frontend/src/features/profile/ProfileForm.tsx) saves city, address, diet, allergens and budget through TanStack Query. Returning shoppers skip setup. [Form tests](../frontend/src/features/profile/profile.spec.tsx) cover validation, retries and expiry. An [HTTP test](../backend/src/modules/identity/identity.e2e-spec.ts) verifies that a stale setup cannot overwrite a saved profile. The [local walkthrough](../README.md#try-the-web-preview) returned 30 matching dish entries for a Bengaluru vegetarian excluding peanuts and tree nuts with a ₹350 limit.
- [x] **F18.4 — Edit preferences.** The [editor](../frontend/src/routes/preferences.tsx) reuses onboarding with a profile-specific TanStack Query. [Component tests](../frontend/src/features/profile/preferences.spec.tsx) check prefilled values, cancellation, retry and account switching. The [HTTP regression](../backend/src/modules/identity/identity.e2e-spec.ts) verifies that an address change keeps the ₹343 cart and makes the old approval stale. Local Chrome also checked two tabs editing the same profile.
- [x] **F18.5 — Signed-in layout.** The [home page](../frontend/src/routes/index.tsx) shows the saved food profile and a [read-only cart](../frontend/src/features/cart/CartPanel.tsx) beside the draft on desktop or above it on phones. The [local walkthrough](../README.md#check-the-signed-in-cart) showed ₹329 over budget after lowering the limit on a ₹629 cart to ₹300. [Component tests](../frontend/src/welcome.spec.tsx) cover refreshing, retrying and changing accounts. Chat remains a draft.
- [x] **F18.6 — Browser verification.** [`pnpm account:verify`](../README.md#verify-the-account-journey) passed locally in fresh desktop and touch-emulated mobile Chrome sessions. Signup, setup, preference edits, cart restoration, refresh, sign-out and return login passed. [Regression tests](../frontend/src/features/profile/profile.spec.tsx) cover an account change during setup, and [route tests](../frontend/src/features/auth/auth.spec.tsx) cover mixed-case links. Physical phone and Render checks remain manual.
- [ ] **F19.1 — Streaming chat.** Stream replies and show readable activity from actual MCP calls.
- [ ] **F19.2 — Ordering interface.** Add dish cards, live cart, totals and approval controls. Test desktop and mobile ordering.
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

- [ ] Repeat all 40 official intents and additional safety cases on the release candidate. Publish measured results and a real failure, diagnosis and regression test.
- [ ] Check public repository access, incremental commit history and secrets. Update README, example environment, test login, token instructions, feature status, architecture and AI usage log.
- [ ] Verify the live app in incognito and the exact endpoints in an external MCP client. Keep it available through 31 January 2027.
- [ ] Explain confirmation enforcement, ask-versus-act decisions and an evaluation failure. Prepare the three-line summary within 600 characters.
- [ ] Target readiness on 26 December. Verify both links before submission by 27 December 2026, 11:59 PM IST. Links lock at submission.
