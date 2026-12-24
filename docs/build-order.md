# Twiggy Genie build order

Build one feature at a time. Define observable behavior, cover failure cases, implement the feature, run checks, update docs and review the change before committing. Keep a real example of a failure and its fix for the walkthrough.

## Start here

1. **Stage F18.7 through F21.2.1 together.** The [last verified Render build](staging.md#8-hosted-verification) was `10575e3`. Its browser saved drafts. Streaming chat, cart approvals and live tracking still need verification on Render. I deploy manually after CI passes. This release reuses Neon migration `0003`, the existing seed and the existing environment.
2. **Next implementation is F21.2.2.** Protect Gemini calls before increasing usage. Fix cart context and suggestion variety next. Keep the single NestJS app, React/Vite, PostgreSQL and existing MCP tools.
3. **Build a usable first version of each extra, then test combinations.** I want to see which features work together before spending time tuning every variation. Each feature needs a real user journey, a failure test and a way to recover. Fix any reproducible safety or checkout failure immediately.

The [local baseline](evaluations.md#f2121-budget-and-mcp-audit) has 40 structured MCP profile checks, 34/40 successful chat tasks with zero detected violations and [8/12 conversational checks](evaluations.md#f212-conversational-replies). Keep those results separate. A profile check cannot establish that an assistant completed an ordering task.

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
- **Release history.** The [CI run for `fcd7aa9`](https://github.com/Hellkryptonium/twiggy-genie/actions/runs/51182934661) failed before the job started. The [next release](staging.md#8-hosted-verification) confirmed the deployed revision in Render and repeated the ordering checks. [CI for `10575e3`](https://github.com/Hellkryptonium/twiggy-genie/actions/runs/51642414649) subsequently passed.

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
- [x] **F18.6 — Browser verification.** [`pnpm account:verify`](../README.md#verify-the-account-journey) passed locally in fresh desktop and touch-emulated mobile Chrome sessions. Signup, setup, preference edits, cart restoration, refresh, sign-out and return login passed. [Regression tests](../frontend/src/features/profile/profile.spec.tsx) cover an account change during setup, and [route tests](../frontend/src/features/auth/auth.spec.tsx) cover mixed-case links.
- [x] **F15–F18 — [Hosted verification](staging.md#8-hosted-verification).** Render marked `10575e3` live. Neon migration `0003`, the catalogue, all ten MCP tools, Gemini 3.5 Flash Lite, approval safeguards and both Chrome layouts passed the staging checks.
- [x] **F18.7 — Auth rate limits.** The [auth middleware](../backend/src/configure-app.ts) supplies the socket address locally and Cloudflare's client address on Render. [Three local HTTP tests](../backend/src/modules/identity/auth-rate-limit.e2e-spec.ts) cover independent limits, invalid headers and direct requests.
- [x] **F19.1 — Streaming chat.** [Send a request](../README.md#try-streaming-chat), watch real MCP activity, read verified reply lines and restore the last 20 turns. [HTTP tests](../backend/src/modules/genie/stream.e2e-spec.ts) check delivery before the next model response. [UI tests](../frontend/src/features/chat/chat.spec.tsx) cover interrupted replies and typed approvals. Desktop and touch-emulated Chrome passed locally. [Render verification](staging.md#10-verify-streaming-chat) is pending.
- [x] **F19.2 — Ordering interface.** [Dish cards](../frontend/src/features/chat/DishCards.tsx), [cart controls](../frontend/src/features/cart/CartPanel.tsx) and approvals share the same chat path and per-account limit. The [Delhi regression](evaluations.md#f192-delhi-selections) covers short selections. Desktop Chrome and mobile emulation passed the ₹2,000 and ₹2,100 checks locally. [Hosted ordering checks](staging.md#11-verify-browser-ordering) remain open.
- [x] **F20 — Tracking.** [Server-sent events](../backend/src/modules/ordering/orders.controller.ts) update the [order card](../frontend/src/features/chat/OrderTracker.tsx) in chat. [Local checks](evaluations.md#f20-live-tracking) covered a dropped stream, a reload, a mobile outage and terminal delivery and cancellation.

## Phase 4.1 · Conversational intelligence and reliability

- [x] **F21.1 — Model usage and baseline.** [Development counters](../ARCHITECTURE.md#measuring-model-use) distinguish model attempts from MCP activity. The [three Delhi conversations](evaluations.md#f211-conversational-baseline) passed 6/12 checks using four model calls. The six misses are the starting point for the next changes.
- [x] **F21.2 — Conversational replies.** [Introductions, help and preference questions](../ARCHITECTURE.md#conversational-replies) use the shopper’s context. [The same 12 turns](evaluations.md#f212-conversational-replies) improved from 6 to 8 passes and used two Gemini calls instead of four. [HTTP tests](../backend/src/modules/genie/dialogue.e2e-spec.ts) cover the displayed choices and stale approvals.
- [x] **F21.2.1 — Budget checks and MCP rehearsal.** Check portions against the budget before city availability when the price floor rules out the request. [Replay all 40 profiles](evaluations.md#f2121-budget-and-mcp-audit) through the SDK and score chat separately. Verify the same office order with a blocked budget and a real second approval prompt.
- [x] **Combined local check through F21.2.1.** Formatting, lint, type checks, 136 unit and component tests, 133 HTTP and MCP tests, catalogue verification and the production build passed. The [local Chrome check](../backend/scripts/verify-account.mjs) passed on desktop and in mobile emulation with Gemini disabled.
- [ ] **Staging checkpoint through F21.2.1.** Push the reviewed changes and deploy the exact green CI revision. Run the [external MCP check](../backend/scripts/verify-mcp.ts). Follow [staging sections 9–15](staging.md#9-verify-auth-rate-limits) for two-network sign-in, desktop and physical phone chat, cart edits, approvals, tracking after reconnect, private diagnostics, conversation and budgets. Record the revision and observed outcomes separately from local checks.
- [ ] **F21.2.2 — Bound Gemini traffic and recover from slow calls.** Extend the [existing retry tests](../backend/src/modules/genie/reliability.e2e-spec.ts). Count every generation and retry across shoppers in one process. Check the current project quota before choosing a limit. For a 15 RPM quota, start with 12 attempts per rolling minute, two in flight and a short bounded wait. Local evaluations and Render can share a project but cannot see each other's counters. Avoid running them together.
  - Use mocked time and parallel shoppers to test bursts, queue expiry, cancellation, 429 cooldown, slow responses and 503 recovery. Respect provider retry timing when available. Keep one retry within the chat deadline. Never replay cart writes or checkout.
  - Preserve verified results when sufficient, otherwise ask a useful question or show the live cart. Keep direct search and checkout working during an outage. Measure queue time and model latency separately from direct turns before changing the current 20-second request and 45-second chat deadlines.
- [ ] **F21.3 — Cart context.** Read the current restaurant, cart and remaining allowance before recommending additions. After declining a ₹277 preview on ₹300, explain the ₹23 remaining and offer a replacement. Ask before changing restaurants or removing anything.
- [ ] **F21.4 — Recommendation variety.** Prefer distinct dishes for broad searches, keep variants for named dishes and avoid repeating the previous cards on “more”. Explain a recommendation using verified price, ETA or rating. Replay the 12 conversational checks.
- [ ] **Core checks before extras.** Exercise the external MCP client, direct adds, a stricter order limit across edits, allergies, a stale approval and the ₹2,000 boundary. Resolve any confirmed safety failure before building on that path. Keep the exact evaluator contract.

## Phase 5 · Enhancements

### First working versions

Keep each change small enough to demonstrate and commit separately. Run the relevant core checks after each change. Stage working features in batches so the last verified revision stays available.

- [ ] **G2 — My usual.** Use the shopper's own repeated, non-cancelled orders. Recheck city, availability, price, diet and allergens before suggesting a reorder. Cover an empty history and a newly excluded ingredient.
- [ ] **B1 — Hinglish.** Support a mixed-language search, quantity edit, exclusion and decline using the existing model and tools. “Do kar do” should change quantity without approving checkout.
- [ ] **B2 — Time of day.** Use the delivery city's local meal time to rank eligible dishes. An explicit request takes priority. Test the change with a fixed clock.
- [ ] **B3 — Voice in and out.** Let the shopper review a transcript, hear a reply and continue by text when permission or browser support is missing. Keep checkout approval explicit. Evaluate Gemini Live only if the simpler approach falls short.
- [ ] **B4 — Weather.** Use city-level conditions when available. Fall back to time-based suggestions on failure. Keep weather off the checkout path.
- [ ] **B5 — Shared orders.** Start with an expiring invite, one restaurant, individual restrictions, a shared total and owner-only approval. Test an unauthorized checkout, simultaneous edits and a stale preview before exposing links.
- [ ] **Product polish.** Give a first-time evaluator an isolated demo journey. Make the remaining budget, reasons for a recommendation, recovery options and past orders easy to find on desktop and phone.

### Combine features and improve weak spots

Write fresh cases before tuning against them. Start with pairs that affect the same cart or constraint, then add a few longer conversations. Keep a separate set unseen until the release rehearsal.

| Combination                           | Expected behavior                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------- |
| Usual order + changed allergy         | Explain the conflict and offer eligible alternatives without changing the cart. |
| Hinglish + “make it two” + order cap  | Preserve the selected dish and enforce the total for both portions.             |
| Voice + ambiguous selection           | Ask one question and wait for explicit approval before ordering.                |
| Group edit + pending approval         | Invalidate the old preview. Only the owner can approve the updated total.       |
| Gemini timeout + successful tool call | Recover verified results or the live cart without replaying the action.         |
| Weather outage + tracking reconnect   | Keep shopping available and recover the same order's status.                    |

- [ ] **F21.5 — Unfamiliar phrasing.** Send Gemini compact conversation context when references or intent need interpretation. Resolve IDs, safety and approval in code. Test follow-ups, corrections and comparisons.
- [ ] **F22.1 — MCP constraints.** Check explicit per-order limits across adds, swaps, quantity changes, preview and placement. Test a client that skips search. Document the distinction between an omitted budget, a saved budget and a request-specific limit.
- [ ] **F22.2 — Recovery.** Test both accepting and declining a real alternative. Require consent before substitutions or any permitted spending change. Keep the original Pune warning separate from a real order above ₹2,000 requiring two approvals.
- [ ] **F22.3 — Independent checks.** Compare observed carts and orders with the original dataset and persisted state. Cover injected text, forbidden dishes, concurrent approvals and cross-user access.
- [ ] **F22.4 — Unseen conversations.** Exercise new wording and the combinations above through chat and equivalent tool sequences where applicable. Record the first failure and add a focused regression for each fix.
- [ ] **F21.6 — Compare results.** Repeat the same 12 turns, the 40 official intents and the independent cases. Separate fulfillment, safe recovery, violations and provider failures. Report tool calls, model attempts, cost when known and latency for direct and model-backed turns separately.
- [ ] **F23 — Conditional model comparison.** Benchmark a second provider on identical cases only if the results justify it. Keep the current provider until the comparison shows a material improvement.

## Phase 6 · Release and walkthrough

- [ ] Repeat all 40 official intents and additional safety cases on the release candidate. Publish measured results and a real failure, diagnosis and regression test.
- [ ] Check public repository access, incremental commit history and secrets. Update README, example environment, test login, token instructions, feature status, architecture and AI usage log.
- [ ] Verify the live app in incognito and the exact endpoints in an external MCP client. Keep it available through 31 January 2027.
- [ ] Explain confirmation enforcement, ask-versus-act decisions and an evaluation failure. Prepare the three-line summary within 600 characters.
- [ ] Target readiness on 26 December. Verify both links before submission by 27 December 2026, 11:59 PM IST. Links lock at submission.
