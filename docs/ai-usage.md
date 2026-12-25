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

The official SDK exercised the full ordering flow locally. No language model participates in the ordering logic.

### MCP schema portability

I tried several local flows and reported Inspector's three warnings on `place_order`. I asked for a shared fix and regression coverage across all tools. Codex reproduced the schema issue with the SDK and found that a plain Zod union still emitted `type: ["string", "null"]`. Codex added descriptions to the string branches in the shared cart schema and extended the [SDK check](../backend/scripts/verify-mcp.ts). The two focused tests failed before the fix and passed afterward.

Codex ran 33 unit tests and 21 end-to-end tests locally. All passed. The first compiled-server check returned HTTP 500 during test profile creation in the sandbox. The same check with local database access passed the ordering flow and verified all 24 occurrences of the three fields across eight tool schemas.

### Phase 3 staging verification

I deployed the ordering release on Render and asked Codex to check the public service. Codex used synthetic staging profiles and a test web account to verify sign-in, sign-out, token rotation, cart restrictions, approval rules, ownership and the simulated delivery lifecycle. The official SDK confirmed all 24 nullable field declarations on the public endpoint. Codex also compared the Neon catalogue with v1 using the read-only staging command.

The [staging results](build-order.md#phase-3--ordering) distinguish the live checks from GitHub Actions. The hosted job never started for the Phase 3 commit, so there is no CI test result for that run.

## Phase 4 · Model and tool connectivity

I chose Gemini and asked to implement and test connectivity and the internal MCP client before adding agent behavior. Codex selected `gemini-3.1-flash-lite` from the available models as a configurable starting point, added Google's SDK and wrote the [provider tests](../backend/src/modules/genie/gemini.spec.ts). A single local smoke request asked for the word `READY` and received it in 1,580 ms with eight input tokens and one output token. The prompt contained no profile or catalogue data. This single sample says nothing about ordering quality.

Codex extracted the existing tool registrations into one factory and tested both SDK transports against local PostgreSQL. An early test hit HTTP 429 while creating a fourth web account. Reusing the shopper from the cart check for logout fixed the test and kept the authentication rate limit in place. The tests compared tool schemas, menus and carts, checked concurrent shoppers and ran the same simulated order flow through each transport.

With the Gemini key disabled, the local suite at this milestone passed 41 unit tests and 24 end-to-end tests. The production build passed and the compiled app returned HTTP 200 on `/api/health` without a key.

### Tool calling, checkout and initial evaluation

I asked to keep shipping one feature at a time. Codex implemented the web-session chat route, bounded Gemini loop, request filters, server-side approval checks and a local evaluation runner. Gemini selects tools from the permitted subset and receives the catalogue results. Code renders prices, handles checkout and checks the reply against the active prompt.

Codex tested live Gemini calls against local PostgreSQL with temporary profiles. A discovery request returned three eligible dishes. A separate order started at ₹343. “Yes, but make it two” produced a ₹686 preview. The old reply was rejected, a separate yes placed the order and the test cancelled it. Automated tests also exercised the two approvals above ₹2,000 without spending model quota.

The first smoke run passed one of three official intents. Codex tightened the distinction between browsing and ordering and added a question for vague requests. The [repeat run](evaluations.md) passed all three. These local results cover a development subset.

The final local check for F16.1 passed formatting, lint, type checking, 53 unit tests, 31 end-to-end tests and the production build with Gemini disabled. The [approval tests](../backend/src/modules/genie/checkout.spec.ts) covered declines, mixed replies, concurrent retries and expiry. At this point a restart still lost the pending prompt.

### F17.1 · Conversation state

I asked for conversation state first, then follow-ups, with tests for each. Codex added [migration 0003](../database/migrations/0003_genie_history.sql), applied it to local Docker PostgreSQL and verified the catalogue against v1. The implementation keeps one thread per profile and ties approvals to a specific login. The [restart test](../backend/src/modules/genie/history.e2e-spec.ts) recovered a pending preview after recreating the server, rejected a second login's attempt to approve it and accepted the original session's reply.

### F17.2 · Follow-ups

Codex added [explicit handling](../backend/src/modules/genie/follow-up.ts) for common edits and clarification replies. During review, Codex identified that selecting a replacement by position could use the filtered menu order. A regression test now checks that the second displayed dish stays second even if the first dish is already in the cart.

Codex also ran a [live Gemini dialogue](evaluations.md#local-follow-up-check) against local PostgreSQL. The first request needed Gemini. Selecting a dish, doubling it, swapping to a milder dish and declining used no further model calls. The temporary test account was removed. This was a local check.

With Gemini disabled, Codex ran the local suite against Docker PostgreSQL. All 53 unit tests and 36 end-to-end tests passed. Formatting, lint, type checking and the production build also passed.

### F16.2 · Full evaluation

I asked for all 40 official intents so I could see where Genie struggled beyond the three smoke cases. Codex extended the [runner](../backend/scripts/eval.mjs), wrote [scoring tests](../backend/src/modules/genie/eval.spec.ts) and compared the returned dish IDs with the supplied catalogue. The original scorer would have accepted cheap street food for a dessert request. The category check caught that error in Mumbai. The test for a second approval uses a copy of the fixture with a higher budget. The official run kept the original ₹400 budget.

Codex kept the agent's ordering policy unchanged during this evaluation. A recommendation for “chicken biryani for two” still fails when the fixture expects a preview and confirmed order. Gemini generated the tool calls. The runner supplied the test shopper's approval only for eligible previews.

The first local invocation stopped before chat for six accounts. Codex added a single retry for rate-limited signups and ran only the six missing IDs. ID 24 hit HTTP 429 and recovered after a two-second wait. Codex checked the combined records for exactly one completed chat per official ID and compared the dishes with v1 for city, open status, diet, allergens and price limits. The [published results](evaluations.md#full-v1-results) show 31/40 passes with zero detected violations. No hosted check was part of this evaluation.

The first type check rejected a synthetic high-budget test built by spreading the JSON fixture. Codex fixed the test by cloning the fixture before changing its budget. With live Gemini disabled, lint, type checking, 57 unit tests, 36 end-to-end tests and the production build passed.

### F16.3 · Ordering and alternatives

I asked to address the ordering and relevance failures one by one and compare all 40 cases using the existing evaluator. Codex implemented a small parser for dish quantities, checked search results against recognized names and categories, and added a one-reply offer to browse alternatives. The [ordering tests](../backend/src/modules/genie/ordering-intent.e2e-spec.ts) use a scripted model with real local MCP tools. They check that a broader model search cannot turn a dessert request into street food or change the named restaurant.

The local Gemini check initially reported only “Gemini unavailable”. A separate SDK diagnostic returned HTTP 402 and a billing error. Codex added a [sanitized billing message and test](../backend/src/modules/genie/gemini.spec.ts). With Gemini disabled, 60 unit tests and 41 end-to-end tests passed, along with lint, type checking and the production build. No staging changes were made.

I replaced the Gemini key. Codex verified connectivity and started a fresh run of all 40 IDs with the original model, scorer and v1 catalogue. The earlier billing failure left 28 cases without a chat response. None of that run's results went into the new comparison. Some requests timed out even with working access. Codex checked model timings separately and reran only cases with no completed chat. The [comparison](evaluations.md#f163-comparison) distinguishes first-pass reliability from task success after recovery.

The fresh run passed 27 cases on the first attempt. Recovering ten missing responses took 17 additional attempts and brought the total to 34/40. Codex verified both summaries against the individual records, checked returned dishes against the v1 catalogue and recalculated the simulated order totals. The three new passes were two-portion orders in Mumbai, Hyderabad and Chennai. The 40 completed chats averaged 3,593 ms, up from 2,733 ms in the baseline.

### F16.4 · Handling the six misses

I asked to treat the six remaining cases as product problems and work through them one at a time. I also wanted to know whether a higher request limit would help during live judging. Codex suggested comparing Flash Lite versions on requests that actually need the model. The default model stayed the same.

Codex wrote the MCP searches, single-reply questions and [regression tests](../backend/src/modules/genie/edge-cases.e2e-spec.ts). The tests supply shopper replies separately. For example, after an unavailable biryani request, a yes shows other chicken dishes and “get the first one” previews the original two portions. The official input files and scoring rules stayed unchanged.

Codex verified the local seed and ran 62 unit tests and 47 end-to-end tests with Gemini disabled. All passed. The [targeted evaluation](evaluations.md#f164-recovery-checks) used a placeholder key and made zero model calls. The two controls passed and the six original misses stayed outside the score. No full 40-case rerun, live model comparison or staging check was performed for this change.

### F16.5 · Fewer Gemini calls

I asked to cut unnecessary Gemini calls and keep the implementation simple. Codex grouped the F16.3 results by request, found five patterns that accounted for 45 calls across 21 chats and extended the [existing search rules](../backend/src/modules/genie/request.ts). Codex wrote the tests and used a placeholder key during the local replay. The model selection, official fixtures and scorer stayed unchanged.

The first replay passed all 21 cases, yet the returned IDs showed three variants of peanut chikki for a vegetarian dinner. Codex changed general meal searches to skip dessert menus and keep one variant per dish. The [HTTP tests](../backend/src/modules/genie/direct-search.e2e-spec.ts) also check that adding an egg exclusion between identical searches removes the old choices. The first attempt at adding these tests to the history suite hit the signup limit. Moving them into their own suite kept the existing rate limits intact.

Codex ran the local checks with Gemini disabled. All 64 unit tests and 50 end-to-end tests passed, along with lint and type checking. The [final replay](evaluations.md#f165-direct-searches) kept all 21 passes with zero model calls. Codex checked the 30 suggestions against the v1 catalogue separately. This milestone includes no hosted verification or live model comparison.

### F16.6 · Timeouts and rate limits

I asked to handle Gemini timeouts and quota limits with a small change that keeps checkout safe. Codex proposed one retry per chat for a timeout or temporary 503, a 500 ms delay and a 15-second pause after a provider 429. Codex implemented those choices, the sanitized failure codes and the evaluator reporting. The model, scoring criteria and checkout contract stayed the same.

Two original tests compared the entire error to a plain Error. Adding a failure code broke that comparison. Codex kept the message checks and added separate checks for the codes, timeout and number of attempts. The [local evaluator check](evaluations.md#f166-provider-failures) used simulated failures and a placeholder API key. The two expected failures were counted separately. The next direct search succeeded.

Codex ran 71 unit tests and 55 end-to-end tests locally with Gemini disabled. All passed. There was no live quota test, full 40-case rerun or staging deploy for this milestone.

### F16.7 · Comparing Flash Lite versions

I asked to compare 3.1 and 3.5 Flash Lite on the same requests. Codex chose the [six-case set](../backend/scripts/model-comparison.ts), implemented the local comparison command and wrote [offline tests](../backend/src/modules/genie/model-comparison.spec.ts). Two messages are original v1 orders. The other four are new prompts with existing profiles and safety expectations. The official dataset and 40-case scoring rules stayed unchanged.

Codex verified the seed and used the configured key for live requests against the local app. The initial 3.1 connectivity probe returned an unexpected reply and 3.5 returned `READY`. Both were kept outside the comparison. The first run favored 3.5 on reliability, while 3.1 was faster on the four cases both passed. Codex repeated the full set with 3.5 first to check that trade-off. The runner handled simulated approvals, cancellations and test account cleanup.

Across [both runs](evaluations.md#f167-flash-lite-comparison), 3.5 passed 10/12 and 3.1 passed 9/12. Codex checked the recorded summaries, dish IDs, profile restrictions and totals against the catalogue. Both models missed the shellfish case in both runs. Codex recommended 3.5 for the rehearsal and left the application default and local environment unchanged.

Codex ran 77 unit tests, 55 end-to-end tests, type checking, lint and the production build. All passed. Official ID 8 also passed through the regular evaluator with no model calls. No staging changes or full 40-case rerun were made.

### F16.7.1 · Model selection and allergy conflicts

I chose Gemini 3.5 Flash Lite after the two live comparisons and asked to fix the shellfish conflict before the rehearsal. Codex updated the fallback model, local configuration and example setting. Codex checked the v1 allergen tags and wrote a small [named dish check](../backend/src/modules/genie/request.ts) with a test against every variant of each covered dish. The old comparison prompt now runs as an HTTP regression test. The five remaining live cases still require actual model calls.

The first type check flagged two tests that treated optional exclusions as a guaranteed list. Codex preserved the concrete array type returned by the request parser. The final local checks passed 79 unit tests, 57 end-to-end tests, type checking, lint and the production build.

Codex verified `READY` on 3.5 and ran [official IDs 1, 3 and 12](eval-results-f16.7.1.jsonl) against the local app. The order used two live generations. Both allergy refusals used zero. The full rehearsal and manual Render release were pending at this point.

### F16.8 · Live rehearsal and unfamiliar wording

I asked for all 40 official requests on 3.5 and a separate check with unfamiliar wording. I was concerned that a few fixed responses could make the sample set look stronger than the product. Codex replaced the ten named allergy rules with the intersection of tags across variants in the v1 menu. Codex also wrote the [ten probes](../backend/scripts/wording.ts), scoring tests and direct MCP checks for all seven allergen tags, rejected cart edits and all eight injected restaurant descriptions.

Codex verified the local seed and ran the [rehearsal](evaluations.md#f168-live-rehearsal). The official run passed 34/40 without chat retries. The first wording run passed 10/10, but inspecting the parsed constraints showed that “less than” prices and “keep … out” exclusions could be lost. Codex added parser checks and repeated the ten probes. All ten passed again. Parsed limits for the 40 official messages were unchanged. Codex cross-checked the saved results and dish totals against v1.

The local checks passed 86 unit tests, 66 end-to-end tests, lint, type checking and the production build. These are automated checks by Codex. No manual walkthrough, Render deployment or organizer evaluation is claimed here.

### F18.1 · Web foundation

I chose the Indian café direction after reviewing a generated concept and asked how to keep the page-per-file workflow I use with Next.js. Codex recommended TanStack Router with React, TypeScript and Vite. The [page](../frontend/src/routes/index.tsx) composes the welcome screen and the [editor](../frontend/src/features/welcome/RequestDraft.tsx) holds the draft in React state. Adding a query cache or a shared store can wait until there is shared data to manage.

Codex researched [Benne & Brew](https://www.thedesigntrip.com/portfolio/benne-and-brew) and [Kaapi Kadai](https://fingerprintscreative.com/work/kaapi-kadai/) for typography and illustration direction. OpenAI image generation produced the concept and the tiffin illustration. Codex encoded the illustration as WebP, wrote the small SVGs and implemented the interface, proxy, NestJS serving and tests. The draft can be copied without calling Gemini.

In the first automated Chrome check, three stacked suggestions pushed the footer below a 390 × 844 viewport. Codex adjusted the spacing and checked again at 320, 390, 768 and 1366 pixels wide. The 390-pixel screen fit without scrolling. The smallest view still scrolls vertically. Codex verified copying, navigation back from a missing page and the health response on both servers. A foreign origin returned 403 and an unauthenticated MCP request returned 401.

The frozen install, lint, type checks, 89 unit and component tests, 67 HTTP end-to-end tests and production build passed locally. Codex also checked the combined `pnpm dev` command. The Chrome checks used temporary local tooling outside the repository. Sign-in, cookie restoration and the manual Render release were pending at this point.

### F18.2 · Accounts and sessions

I chose TanStack Query for signup, login and session management and kept the café design. Codex implemented the [shared form](../frontend/src/features/auth/AuthForm.tsx), [session query](../frontend/src/features/auth/session.ts), route checks and sign-out using the existing Better Auth endpoints. An extra profile read distinguishes a new account from an expired session. For example, a 404 on the profile immediately after signup leaves the shopper signed in.

Codex added [component tests](../frontend/src/features/auth/auth.spec.tsx) and extended the [HTTP session test](../backend/src/modules/identity/identity.e2e-spec.ts). The first lint run warned that form values could be files. Codex changed the form to read only text fields and left password whitespace intact.

Codex used a disposable account on Docker PostgreSQL with Gemini disabled. Local Chrome checked signup, reload, duplicate email, wrong password, login, sign-out and cookie removal across the NestJS build and Vite proxy. The saved-city check used the profile API to create a Pune profile. The browser form for that step belongs to F18.3. Layouts were checked at 320, 390, 768 and 1366 pixels wide. The local suite passed 97 unit and component tests and 67 HTTP end-to-end tests. These were automated checks. Render and a manual walkthrough remain unverified.

### F18.3 · Profile onboarding

I asked for profile onboarding with TanStack Query and the same café design. Codex built the [form](../frontend/src/features/profile/ProfileForm.tsx), connected it to the existing profile API and added [component tests](../frontend/src/features/profile/profile.spec.tsx). The endpoint also supports edits, so Codex added `If-None-Match: *` to the first save. The [HTTP test](../backend/src/modules/identity/identity.e2e-spec.ts) verifies that a second setup tab gets a 412 and leaves the original profile intact.

The first Chrome check showed the diet cards stacked in Vite even though the production build had the intended grid. Codex made Tailwind scan the React source explicitly and checked the layout again at 320, 390, 768 and 1366 pixels wide.

In automated local Chrome checks, Codex signed up, selected Bengaluru and Vegetarian, excluded peanuts and tree nuts, then changed the ₹500 preset to ₹350. All 30 dish previews returned by restaurant search matched the saved diet, allergen tags and budget. Reloading and signing back in both skipped setup. The checks used disposable accounts on Docker PostgreSQL with Gemini disabled.

Lint, type checks, 102 unit and component tests, 67 HTTP end-to-end tests and the production build passed locally. A manual walkthrough and Render verification remain pending.

### F18.4 · Edit preferences

I chose to reuse the onboarding form and TanStack Query. I wanted a profile edit to invalidate a pending checkout. The server already cleared confirmations on a successful profile save. Codex connected the [editor](../frontend/src/routes/preferences.tsx) to that transaction and added a version check to prevent a second tab from overwriting newer preferences. The [component tests](../frontend/src/features/profile/preferences.spec.tsx) cover saved values, cancellation, retry, expiry and switching accounts.

The first attempts to add a checkout regression to the Genie suites hit HTTP 429 on signup and then chat. Codex moved the scenario to the [identity HTTP suite](../backend/src/modules/identity/identity.e2e-spec.ts) with its own shopper. The rate limits stayed unchanged. A rejected save kept the pending approval. A successful address change kept the cart and made the old approval stale.

Codex ran local Chrome against Vite and the NestJS build with disposable Docker accounts and Gemini disabled. Cancel preserved the preview. After saving, the old “yes” returned `STALE` and a second tab could not overwrite the edit. A change to Pune, Jain and ₹300 survived reload and blocked checkout of the original ₹343 cart. A second account opened with its own details. The form was checked at 320, 390, 768 and 1366 pixels wide.

Lint, type checks, 106 unit and component tests, 68 HTTP end-to-end tests and the production build passed locally. These checks were automated. A manual walkthrough and Render verification remain pending.

### F18.5 · Signed-in layout

I asked for the café design to carry through to a responsive chat and cart layout with the shopper’s saved preferences. Codex reused the [draft](../frontend/src/features/welcome/RequestDraft.tsx), added a [profile summary](../frontend/src/features/profile/FoodProfile.tsx) to the page and connected a [read-only cart](../frontend/src/features/cart/CartPanel.tsx) to the existing API. The session summary leaves out the delivery address. Codex added an optional profile check on cart reads and [tests for account changes](../frontend/src/welcome.spec.tsx).

The first component run failed because the installed icon library lacked the selected rupee icon. Codex replaced it with the available wallet icon. Type checking also caught a mismatch between the form’s string keys and the seven allergen names. Codex fixed the comparison. The first browser check matched both desktop and mobile totals, so the check now reads the total from the itemised cart.

Automated Chrome checks used Vite and the NestJS build at widths of 320, 390, 768, 1024 and 1366 pixels. A cart refresh preserved the draft. Lowering the budget to ₹300 kept both dishes and showed ₹329 over budget. A second shopper started with an empty cart. Codex also tested the [PowerShell walkthrough](../README.md#check-the-signed-in-cart) with generated local credentials. The temporary account setup initially returned 403 until the test supplied the configured local origin. The application’s origin checks stayed in place.

Lint, type checks, 109 unit and component tests, 68 HTTP end-to-end tests and the production build passed locally. The checks used disposable accounts on Docker PostgreSQL with Gemini disabled. A manual walkthrough and Render verification remain pending.

### F18.6 · Browser verification

I wanted to check the complete account journey before connecting chat. Codex added [`pnpm account:verify`](../backend/scripts/verify-account.mjs) using Playwright Core and locally installed Chrome. The check starts the built app on loopback, uses fresh browser contexts and removes the temporary accounts. It runs separately from CI.

A two-tab Chrome check found that one shopper’s unfinished form could create a profile for a second shopper after a cookie change. Both accounts had no profile, so the existing first-save check passed. Codex added an expected user ID check to [session-based profile requests](../backend/src/modules/identity/identity.service.ts) and extended the [HTTP](../backend/src/modules/identity/identity.e2e-spec.ts) and [form tests](../frontend/src/features/profile/profile.spec.tsx). A repeat returned 409, cleared the first address and city, and left the second profile absent. Mixed-case links also exposed a routing issue. The [layout](../frontend/src/routes/__root.tsx) now uses the matched route ID. Both `/PREFERENCES` and `/ONBOARDING` redirected to sign-in on replay.

Desktop Chrome at 1366 × 768 and mobile Chrome emulation with touch at 390 × 844 passed signup, reload during setup, cancel and save, cart refresh, sign-out and return login. The saved ₹350 limit and dosa returned with a blank draft. The desktop run also checked duplicate signup and the mobile run checked wrong-password recovery. Better Auth warned about a shared rate limit on loopback. Proxy settings stayed unchanged.

The frozen install, lint, type checks, 112 unit and component tests, 68 HTTP end-to-end tests and production build passed locally. These were automated checks with Gemini disabled. A physical phone and Render remain unverified.

### F15–F18 · Render verification

I deployed manually and asked Codex to check the hosted app before starting browser chat. On 24 December 2026 UTC, Codex confirmed `10575e3` was live in the Render dashboard, compared the served assets with a fresh build and checked migration `0003` and catalogue fidelity with read-only Neon queries.

Codex ran the [MCP SDK check](staging.md#6-verify-ordering), PowerShell requests and a temporary Playwright adaptation of the [local account check](../backend/scripts/verify-account.mjs) against Render. The [hosted results](staging.md#8-hosted-verification) include desktop and emulated mobile Chrome, a stale form after switching accounts, a replayed high-value approval and [one search that reached Gemini](evaluations.md#hosted-smoke-check). The full intent suite was not repeated on staging.

Codex repeated the local checks with Gemini disabled. GitHub Actions stopped before running tests. The Render logs also showed Better Auth’s shared rate-limit warning. Proxy settings stayed unchanged pending verification of the forwarded client address. A physical phone check remains open.

### F18.7 · Better Auth rate limits

I asked to fix the shared limit before F19.1. Codex checked the installed Better Auth implementation, Render's documentation and Cloudflare's header rules. The public response showed Cloudflare in the path. The Render log identified a missing usable address without showing the incoming headers.

Codex wrote [three HTTP tests](../backend/src/modules/identity/auth-rate-limit.e2e-spec.ts) and reproduced the problem locally before editing the [auth middleware](../backend/src/configure-app.ts). With a simulated forwarded chain, the second client's first attempt got 429. After the change it reached form validation (400) while the first client remained limited. In a separate local production build check, an invalid client header triggered the shared warning and the fourth request still returned 429.

Lint, type checks, 112 unit and component tests, 71 HTTP tests, the production build and both Chrome account journeys passed locally. The browser checks no longer logged the shared-limit warning. The [two-network Render check](staging.md#9-verify-auth-rate-limits) awaits manual deployment.

### F19.1 · Streaming chat and MCP activity

I wanted chat to keep the café design and show the work behind a recommendation. Codex implemented [streaming on the existing POST](../backend/src/modules/genie/genie.controller.ts), instrumented the actual MCP calls and connected the [React panel](../frontend/src/features/chat/ChatPanel.tsx) to history and the cart using TanStack Query. The server sends verified reply lines after resolving the answer. Tool activity can arrive earlier.

The first HTTP tests affected another test's conversation and reached the existing request limit. Codex moved the [stream checks](../backend/src/modules/genie/stream.e2e-spec.ts) into a separate app fixture. A Windows build also confused `Chat.tsx` with `chat.ts`, so the component became `ChatPanel.tsx`. A Chrome inspection failed when the reader cancelled the completed response. Releasing the reader lock preserved the response for inspection on repeat.

Codex extended [the automated Chrome journey](../backend/scripts/verify-account.mjs) with a direct search and reload. A separate [local walkthrough](evaluations.md#f191-browser-check) used temporary accounts, declined the cart preview on both layouts and exercised live Gemini on desktop.

The final local run passed lint, type checks, 117 unit and component tests, 75 HTTP tests, the production build and both Chrome journeys with Gemini disabled. Hosted streaming and a physical phone remain unverified.

### F19.2 · Browser ordering

I asked for dish cards, cart controls and dedicated checkout buttons in the same design. In my Delhi test, Genie suggested Rogan Josh and Kung Pao Chicken but lost the list when I said “second one”. I also reported that CI had passed. Codex checked [run 3](https://github.com/Hellkryptonium/twiggy-genie/actions/runs/51642414649) for `10575e3`. That run covers the earlier pushed revision.

Codex connected the [cards](../frontend/src/features/chat/DishCards.tsx) and [cart](../frontend/src/features/cart/CartPanel.tsx) to the existing chat request. It added [selection tests](../backend/src/modules/genie/selection.e2e-spec.ts) using a controlled ranking, real MCP tools and the seeded database. The [Delhi replay](evaluations.md#f192-delhi-selections) now reaches the ₹231 preview without another model call. The local catalogue also explained the empty dosa search.

Codex extended the [account journey](../backend/scripts/verify-account.mjs) to cover adding a dish, declining, reviewing and reloading. A separate Chrome run caught a split mobile price and stalled on the 21st chat request across two shoppers. A [two-account test](../backend/src/modules/genie/stream.e2e-spec.ts) reproduced a 429 on the second account's first request. Codex kept prices together and scoped the 20-request chat limit to the authenticated account. Both layouts then passed in one run.

Local lint, type checks, 121 unit and component tests, 82 HTTP tests and the production build passed. Desktop Chrome and mobile emulation showed one approval at ₹2,000 and two at ₹2,100. Codex placed and cancelled simulated ₹2,100 orders locally. These checks used no live Gemini calls. Render verification is pending.

### F20 · Live order tracking

I chose server-sent events and wanted the chat to recover the current order status after a disconnect. Codex reused the [existing simulator and ownership checks](../backend/src/modules/ordering/orders.controller.ts), exposed the order ID in the placement response and added a [tracking card](../frontend/src/features/chat/OrderTracker.tsx) to the existing café design. The server checks each connected order every five seconds. The [architecture notes](../ARCHITECTURE.md#live-order-tracking) explain the read cost and why the current snapshot is enough.

Codex added [HTTP tests](../backend/src/modules/ordering/ordering.e2e-spec.ts), [component tests](../frontend/src/features/chat/chat.spec.tsx) and reload and cancellation checks to the [Chrome journey](../backend/scripts/verify-account.mjs). A separate [local run](evaluations.md#f20-live-tracking) interrupted the desktop stream after acceptance, reloaded during preparation and reached delivery with one placement. Mobile emulation recovered after an offline interval and received the cancellation.

Local lint, type checks, 123 unit and component tests, 85 HTTP tests, the production build and both Chrome journeys passed. No Gemini calls, migration or new configuration were needed. Render streaming and physical phone checks are still open.

### F21.1 · Model visibility and conversational baseline

I asked how often Genie really uses Gemini after my Delhi test. I saw three variants of Bhel Puri, an unexplained failure when adding a dish from a different restaurant, and the same generic question twice when I asked who Genie was. With limited API quota, I wanted a baseline before changing the conversation logic.

Codex reused the existing usage records for [development diagnostics](../ARCHITECTURE.md#measuring-model-use) and added [three conversations](../backend/scripts/conversation.ts) to the evaluation runner. The scorer reads the actual cart after each turn. The extra Rogan Josh search makes the conflict reproducible independently of the model ranking. Codex added [scorer](../backend/src/modules/genie/eval.spec.ts), [HTTP](../backend/src/modules/genie/stream.e2e-spec.ts) and [browser component](../frontend/src/features/chat/chat.spec.tsx) tests.

Codex ran the [live local baseline](evaluations.md#f211-conversational-baseline) with Gemini 3.5 Flash Lite. Six of twelve checks passed. Three turns used four model calls without a provider failure. Both introduction questions reached Gemini, then the server returned its generic clarification. The protected cart still needed a useful explanation. This milestone records the behavior before changing it.

Local lint, type checks, 126 unit and component tests, 86 HTTP tests and the production build passed. Codex checked the development labels and reload behavior in desktop Chrome and mobile emulation with a simulated model response. Both production Chrome journeys passed without the labels. The hosted build remains unchanged.

### F21.2 · Conversational replies

I wanted Genie to answer naturally and keep model calls low. In my earlier test, “who are you” repeatedly produced a question about cuisine. Codex added a [dialogue helper](../backend/src/modules/genie/dialogue.ts) for common questions and comparisons, updated the Gemini instructions and limited model-written questions to short food preferences. The server still supplies profile facts and checks cart changes and approvals. The [HTTP tests](../backend/src/modules/genie/dialogue.e2e-spec.ts) include an invented price and an unverified allergy claim.

The first free-form check returned HTTP 503. The separate Gemini diagnostic reported a billing problem. I restored API access and Codex verified `READY`. During live checks a request for food suggestions was mistaken for conversation, and a question about the fastest displayed dish produced a new menu search. Codex adjusted the instructions and made explicit price and ETA comparisons use the existing cards. The [comparison notes](evaluations.md#f212-conversational-replies) distinguish the development attempts from the recorded run.

Codex reran the same 12 checks. Eight passed with two Gemini calls and zero detected violations. The four remaining misses concern cart context and repetitive suggestions. Local lint, type checks, 135 unit and component tests, 90 HTTP tests, the production build and both Chrome journeys passed. With the key disabled, desktop Chrome and mobile emulation also completed eight turns each, including the request for one question, the fastest-option comparison, the ₹277 preview and a decline. No deployment was made.

### F21.2.1 · Budget and MCP audit

I challenged the explanation that Pune had no paneer biryani. I wanted Genie to check whether the office order could fit the budget first. Codex compared the 40 profiles with the tool schemas and found that search accepted only a unit price and the token endpoint required a budget missing from 39 fixtures. Codex implemented quantity-aware discovery, reused the runner's ₹1,000 default for omitted evaluation budgets and separated a budget warning from an actual second approval in the scorer.

Codex generated [SDK checks](../backend/src/modules/mcp/discovery.e2e-spec.ts) and ran the [local chat replay](evaluations.md#f2121-budget-and-mcp-audit). Adding the Hyderabad comparison initially pushed the shared test shopper past the chat rate limit. The comparison now uses a separate shopper. The production limit stayed unchanged. Local lint, backend type checking, build, 82 backend unit tests and 133 HTTP and MCP tests passed. No hosted verification or deployment was performed.

### Release planning after F21.2.1

I suggested building small working versions of the extras before tuning combinations. Codex reviewed the release changes, recommended staging the current browser and API together and updated the [build order](build-order.md#start-here). The next implementation was slow-call recovery and shared request limits. At planning time the active project quota had not yet been checked; I later confirmed it was 15 RPM.

Codex ran the combined local checks. Formatting, lint, types, catalogue verification, 136 unit and component tests, 133 HTTP and MCP tests and the production build passed. The local [browser check](../backend/scripts/verify-account.mjs) passed on desktop and in mobile Chrome emulation with Gemini disabled. This run did not exercise live Gemini, a physical phone or Render.

### F21.2.2 · Free-plan Gemini traffic protection

I confirmed the configured free-plan quota is 15 requests per minute and asked to avoid provider timeouts and quota exhaustion. GitHub Copilot added a per-process rolling-window guard with a 12-attempt limit, two active requests, at most eight queued requests and a two-second queue deadline. It counts each `GeminiService.turn`, including the application's retry. When Gemini fails after MCP has returned eligible dishes, the app keeps those verified choices and does not change the cart.

GitHub Copilot also added queue and provider latency as separate per-attempt metrics. Existing evaluation scoring is unchanged; new evaluation output can report the two durations separately. The installed SDK exposes provider error status but no retry delay, so the existing 15-second 429 cooldown remains. This limit is per process: local evaluations and Render do not share a counter. I will not run them concurrently against the free-plan project.

The focused Gemini and evaluation unit suites passed 33 tests. The focused reliability HTTP suite passed six tests against local PostgreSQL, including retry exhaustion, verified-result fallback, cooldown, deadline and cart safety. The full checks then passed formatting, lint, workspace type checking, 141 unit and component tests, 134 HTTP and MCP tests and the production build. These automated tests use mocked model responses. I did not call the live model, deploy, or run a full evaluation for this change.

### F21.3 · Cart-aware additions

The cart check distinguishes an estimate from a total the server can preview. GitHub Copilot added live cart and restaurant context to chat handling, then rechecked any proposed quantity, price, budget and restaurant before an edit. After the user declines a ₹277 preview under ₹300, the server reports the ₹23 remaining and offers one selected, same-restaurant replacement without mutating the cart.

GitHub Copilot added the [dialogue journey](../backend/src/modules/genie/dialogue.e2e-spec.ts) for decline and explicit replacement, plus [follow-up journeys](../backend/src/modules/genie/follow-up.e2e-spec.ts) for ambiguous lines, model-directed over-budget additions and milder swaps. The server may ask for clarification before changing restaurants or removing anything, and no edit is committed from stale or model-estimated context.

The full HTTP run found that a standalone **no** after a chat-only allergy or unavailable search was falling into a generic clarification path instead of declining safely. GitHub Copilot routed a non-checkout standalone no to `DECLINED` and kept `replyTo`-bound checkout handling separate. A focused replay passed 17 tests, then the full run passed 134 HTTP/MCP tests, with 141 unit/component tests and the production build also passing.

Before F21.4, I ran a local combination checkpoint. The targeted stale, follow-up, history, selection and edge suites passed 22/22. Browser checks through `pnpm dev` verified the ₹286 preview, ₹228 same-restaurant replacement, over-budget and cross-restaurant clarification, explicit removal and a live budget change. Lowering the saved budget from ₹300 to ₹200 kept the ₹286 cart, showed “₹86 over budget” and rejected a standalone yes with “Please preview your cart again before confirming.” The checkpoint used no deployment or live Gemini call.

### F21.4 · Recommendation variety

Broad searches should keep the original category on “more” and allow named variants. GitHub Copilot added base-dish deduplication for broad and meal searches, preserved variants for explicitly named dishes and saved the previous direct-search scope. The “more” branch filters previous IDs and reruns that scope. Recommendation text now includes verified price, ETA and rating, while an occupied-cart recommendation loads live cart and menu context instead of asking the model to infer the allowance.

The focused direct-search and dialogue suites passed 9/9. The full local gates passed formatting, lint, type checking, 141 unit/component tests, 134 HTTP/MCP tests and the production build. The 12-turn local conversation replay passed 12/12 with zero violations, zero model calls and no failed tools.

### Phase 4.1 · Release review

I used GitHub Copilot for F21.2.2 through F21.4 after pushing `3e526b5`. I asked Codex to review those changes, finish the core checks and make a busy chat explain the wait. I manage the push and manual Render deployment. I confirmed that live chat worked on the previous release after correcting its key.

Codex found that the two-second queue could expire without waking at the minute boundary and report a local delay as a provider limit. Codex added a wake-up timer, a visible wait, a bounded retry and a request reference that matches redacted server logs. The [stream test](../backend/src/modules/genie/stream.e2e-spec.ts) simulates a rejected provider request and checks the reference and privacy of the warning. The [browser component tests](../frontend/src/features/chat/chat.spec.tsx) check that an approval is never resent automatically.

Codex also corrected an explicit non-veg search that could show vegetarian dishes, preserved quantity on “more” and changed the replacement card to explain the swap before offering it. The [local checks](evaluations.md#phase-41-release-checks) passed 148 unit and component tests, 137 HTTP and MCP tests and 12 conversation checks. Codex also tested a dropped connection and a simulated provider rejection. The [evaluator](../backend/scripts/eval.mjs) now uses the same error codes as the server. The built app passed the desktop and emulated mobile account journey. A separate minute-long HTTP check used a simulated provider. These checks did not consume live Gemini quota or verify the new code on Render.

### Phase 4.1 · Hosted verification

I pushed the reviewed changes and handled the Render deployment. I asked Codex to verify the hosted application before starting the extras. Codex checked GitHub Actions for `abca733`, compared the public web assets with the local build and ran the external MCP client. Codex adapted the existing browser checks in memory for synthetic staging accounts. The [staging record](staging.md#20-phase-41-release) separates desktop Chrome and mobile emulation from checks that need a physical phone or a second network.

The [live observations](evaluations.md#phase-41-on-render) include Gemini usage for an actual search, an account-limit countdown and a stale checkout reply. Two initial test assumptions needed correction. The identity response includes the full name “Twiggy Genie”, and the restricted Delhi search had only three distinct dish names. Codex repeated the checks against the rendered reply, saved history and actual catalogue results. The remaining issue is how to offer alternate listings when all the base names have been shown. Only documentation changed during this verification.
