# Twiggy Genie architecture

[Project overview](README.md) · [Checkout](#why-checkout-requires-a-preview-id) · [Conversation state](#conversation-state-and-follow-ups) · [Guardrails](#discovery-rules) · [Evaluation](#measuring-task-success)

## System overview

I kept one NestJS service and one PostgreSQL database per environment. Both entry points reach the [same MCP tool factory](backend/src/modules/mcp/mcp-server.factory.ts). The browser also reads the cart and receipts directly so it can recover after a dropped chat response.

```mermaid
flowchart TD
    Browser["React web app"] -->|"Session cookie · streaming chat"| Genie["Genie in NestJS"]
    Client["External MCP assistant"] -->|"Bearer token · Streamable HTTP"| Remote["/mcp"]
    Genie <-->|"Unfamiliar requests"| Model["Gemini"]
    Genie -->|"In-process MCP client"| Tools["Shared MCP tools"]
    Remote --> Tools
    Tools --> Commerce["Catalogue, cart and orders"]
    Browser -->|"Account, cart and receipts"| API["REST API"]
    API --> Commerce
    Commerce -->|"Status events · SSE"| Browser
    Commerce --> DB[("PostgreSQL")]
    Genie -->|"History and order memory"| DB
```

### Data ownership

| [Tables](database/src/schema.ts)       | What they own                                                                                                                                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Users, accounts, sessions and profiles | A login or evaluation identity resolves to one profile. The server uses that identity to scope each operation.                                                                       |
| Restaurants and dishes                 | The original IDs are preserved. A menu joins dishes to their restaurant. Price, allergens, spice, preparation time and location determine eligibility and ETA.                       |
| Cart items and confirmations           | A profile has one personal cart. The profile row also holds explicit MCP cart limits. A preview stores a snapshot, expiry and owner. Genie ties approval to the issuing web session. |
| Shared orders, members and items       | A group owns a separate basket. Each participant edits their own lines. Only the owner can approve the group checkout.                                                               |
| Orders and Genie turns                 | Order snapshots support receipts, tracking and repeat preferences. Turns hold recent messages and search context. Deleting the conversation leaves the order history intact.         |

### Three decisions to trace

1. **Why store the confirmation ID?** A model response cannot establish that the cart still matches what the shopper saw. [Placement](backend/src/modules/ordering/orders.service.ts) rechecks the snapshot under a lock and consumes the approval in the transaction that creates the order.
2. **When should Genie ask?** “Make it two” can update one cart line directly. With two lines, [the follow-up handler](backend/src/modules/genie/follow-up.ts) asks which dish. An unfamiliar request can use Gemini, but it cannot give itself checkout permission.
3. **What did an evaluation miss?** Safe-looking cards hid a lost peanut exclusion. The [U2 replay](docs/evaluations.md#focused-checks) checks stored state and a conflicting dish after reload. It also checks that a preference in chat doesn't rewrite the profile.

The sections below explain how each decision changed during the build. The [deployment notes](docs/staging.md) distinguish local checks from a verified hosted revision.

## Decisions behind the build

### Test the ordering rules before connecting a model

I wanted to be able to change the model later without rewriting how Twiggy decides what a user can eat. I started with two clients I could test directly, PowerShell and MCP Inspector. Both reach the same [catalogue service](backend/src/modules/catalogue/catalogue.service.ts). The server loads the current profile for every request. That costs a database lookup, but the next request picks up a budget change even when the bearer token stays the same.

The [profile test](backend/src/modules/identity/identity.e2e-spec.ts) makes this concrete. After a user lowers their budget to ₹100, the existing token returns no results for a minimum price of ₹101. A future model can suggest filters without getting authority to raise that limit.

### Check the MCP contract separately from the conversation

I wanted to know what an external client could verify without Gemini. The [SDK tests](backend/src/modules/mcp/discovery.e2e-spec.ts) issue fresh evaluation tokens and call the HTTP endpoint. Genie uses the [same tool factory](backend/src/modules/mcp/mcp-server.factory.ts) in memory. Both clients get menu facts. The v1 `expect` fields belong to the evaluator and stay outside the tool responses.

The [test client](backend/test/v1-search.ts) builds structured search arguments from the supplied text. It checks eligibility against the original JSON files, sharing only the city coordinates with the app for the travel estimate. That catches a missing eligible restaurant even if every dish returned looks safe. It requires a separate [chat run](docs/evaluations.md#v1-dataset-and-mcp) to check how Genie understood the message.

### Carry a request limit through checkout

I wanted an external client to be able to skip search and still enforce “within ₹600”. A search can be one of several comparisons before a choice. Saving every search as a cart restriction would make browsing change checkout.

The [MCP factory](backend/src/modules/mcp/mcp-server.factory.ts) accepts optional order limits on an add, update or preview. [Migration 0006](database/migrations/0006_cart_limits.sql) keeps them on the profile row because the app has one personal cart per profile and already locks that row. The [cart service](backend/src/modules/ordering/cart.service.ts) reprices the whole cart and [applies the tighter limits](backend/src/modules/ordering/cart-limits.ts) inside the transaction. A failed change rolls back. A new client, an omitted field or a higher cap cannot undo a restriction. Removing the last item or placing the order clears it. The profile budget and exclusions stay in force throughout.

For example, D0005 at ₹286 fits twice under ₹600. The [SDK check](backend/src/modules/mcp/discovery.e2e-spec.ts) tried a higher limit from a second connection and still couldn't add a third portion. The cost is that the client has to supply its limits when it first writes or reviews the cart. Genie already checks its own chat limits on the server. Gemini can't set a permanent preference by passing a tool argument.

### Keep the first deployment small

I picked a single NestJS backend and started locally with Docker. This lets me test a schema change and inspect the generated SQL before applying it to Neon. It also means the web app and MCP clients will share the same deployment. A release that changes a column has to work with the version of the app still serving requests. The [release procedure](docs/staging.md#5-release-a-schema-change) covers that transition.

### File-based pages in one deployment

I wanted a familiar page-per-file structure and a warm Indian café look. The [welcome page](frontend/src/routes/index.tsx) owns the layout and the [request editor](frontend/src/features/welcome/RequestDraft.tsx) owns its temporary text. The illustration, Fraunces headings and DM Sans body text ship with the app. Only sending a request starts a Genie turn. The server handles Gemini access.

| Location under `frontend/src`                   | Responsibility                                          |
| ----------------------------------------------- | ------------------------------------------------------- |
| `routes/__root.tsx`                             | Shared header, outlet and missing-page view             |
| `routes/index.tsx`                              | Signed-in home page at `/`                              |
| `routes/login.tsx` and `routes/signup.tsx`      | Account pages at `/login` and `/signup`                 |
| `routes/onboarding.tsx` and `features/profile/` | First-time setup at `/onboarding` and its form          |
| `routes/preferences.tsx`                        | Saved preferences at `/preferences` using the same form |
| `features/auth/`                                | Shared form, account controls and session query         |
| `features/cart/`                                | Cart query, line controls and order review              |
| `features/group/`                               | Invitations, shared contributions and owner checkout    |
| `features/chat/`                                | Streaming, tools, dish cards, approvals and tracking    |
| `features/profile/FoodProfile.tsx`              | Saved diet, budget, allergen exclusions and edit link   |
| `features/welcome/`                             | Components and small illustrations for this screen      |
| `components/ui/`                                | Reusable controls such as `Button`                      |
| `lib/health.ts`                                 | Browser request to `/api/health`                        |
| `styles.css` and `assets/`                      | Tailwind theme, fonts and shared artwork                |

TanStack Router generates `routeTree.gen.ts` during Vite development and builds. Keep that file in version control so type checking can run before the first build. Edit the route files to change URLs. The draft uses React state and disappears on refresh.

The [development proxy](frontend/vite.config.ts) translates the local Vite origin to the API origin and leaves foreign origins for Nest to reject. In production [Nest serves the build](backend/src/serve-frontend.ts) on the API origin. Only page requests can fall back to HTML. For example, a browser can refresh a nested page while an unknown `/api` path still returns 404 and `/mcp` still requires a bearer token. The [routing test](backend/src/modules/health/health.e2e-spec.ts) checks these boundaries.

### Browser sessions and food profiles

I chose TanStack Query for session management. Better Auth owns the session cookie. The [shared form](frontend/src/features/auth/AuthForm.tsx) submits signup and sign-in to Better Auth, then refreshes the [session query](frontend/src/features/auth/session.ts). The session query holds the user ID, name, expiry and a profile summary with the ID, city, diet, allergens and budget. It drops the address and coordinates. The app leaves passwords and tokens out of local storage and the query cache.

The [root layout](frontend/src/routes/__root.tsx) waits for `GET /api/auth/get-session` before showing a draft. An anonymous response takes the shopper to sign-in. A valid session triggers `GET /api/profile`. This costs a second read but reuses both existing endpoints. A 404 here is normal immediately after signup. A 401 means the session is gone. A failed server check offers a retry without resubmitting the password.

Reload, tab focus and session expiry trigger another check. A change of user remounts the page so draft text cannot carry over. [Sign-out](frontend/src/features/auth/Account.tsx) waits for the server before clearing session data. An external MCP token has its own lifetime. The [component tests](frontend/src/features/auth/auth.spec.tsx) cover account changes and failed requests, and the [HTTP tests](backend/src/modules/identity/identity.e2e-spec.ts) verify the cookie against PostgreSQL.

### Isolated demo

I wanted an evaluator to try checkout without creating a login. A shared account would also share the last visitor's cart, conversation and usual order. The [demo endpoint](backend/src/modules/identity/demo.ts) creates a new Better Auth user without a password, inserts the same sample food preferences for each visitor and sets the session cookie. A signed-in browser gets HTTP 409 if it tries to start another demo.

The [sign-in page](frontend/src/features/auth/AuthForm.tsx) sends an empty object and refreshes the existing session query. The profile is already complete, so the router opens chat. The demo needs no Gemini call to start. It uses the same MCP tools, restrictions and checkout approvals as a regular shopper. In the [two-session check](docs/evaluations.md#p1-isolated-demo), approving ₹572 on desktop left the phone's dosa preview intact.

[Migration 0005](database/migrations/0005_demo_expiry.sql) adds one nullable timestamp to the user. Only the server sets it. The [identity service](backend/src/modules/identity/identity.service.ts) caps web access and any profile token at that deadline, 24 hours after creation. Sign-out ends the browser session. The next demo start after expiry deletes expired users and PostgreSQL removes their dependent rows. This keeps cleanup in the existing app. If nobody starts another demo, expired rows stay in the database.

Better Auth allows five demo attempts per minute per client IP in each app process. A room full of evaluators on the same network can share that limit. Regular sign-in has its own allowance.

### Auth rate limits

I wanted to fix the shared sign-in limit before connecting browser chat. On Render, Better Auth logged that it could not identify the client. With its default settings it expects a single address in `X-Forwarded-For`. In the [HTTP reproduction](backend/src/modules/identity/auth-rate-limit.e2e-spec.ts), a forwarded chain put two clients in the same bucket. The second client's first request returned 429.

The [middleware](backend/src/configure-app.ts) replaces that header only for `/api/auth/`. Locally it uses the socket peer. When [Render sets `RENDER=true`](https://render.com/docs/environment-variables), it takes one valid IPv4 or IPv6 address from [`CF-Connecting-IP`](https://developers.cloudflare.com/fundamentals/reference/http-request-headers/#cf-connecting-ip). A missing, malformed or multi-address value leaves Better Auth's shared fallback in place. The existing limits and Express proxy settings stay unchanged.

This assumes public requests come through [Render's Cloudflare edge](https://render.com/docs/ddos-protection) and the edge controls the header. IP validation alone cannot establish who set it. Keep direct access restricted to trusted services. Users sharing a public address can still share a limit. The [hosted check](docs/staging.md#9-verify-auth-rate-limits) needs two different networks.

### First-time profile setup

I chose to keep using TanStack Query for profile onboarding. One form collects all five fields. The [root layout](frontend/src/routes/__root.tsx) checks whether the session has a saved profile to decide when to show [onboarding](frontend/src/routes/onboarding.tsx). An unfinished account returns to setup on reload. The unsaved fields live in the form and reset on reload. A returning shopper with a profile goes straight home.

The [form](frontend/src/features/profile/ProfileForm.tsx) requires an explicit city, delivery address, diet and whole-rupee budget. An empty allergen selection sends an empty array. There is no geocoding step. The existing ETA calculation uses the city centre when coordinates are absent. The [mutation](frontend/src/features/profile/profile.ts) refreshes the session after a save so the next page uses the persisted city. A failed save leaves the fields available to retry.

The normal `PUT /api/profile` can update an existing profile. Onboarding sends `If-None-Match: *` so a stale tab cannot replace an earlier save. The [service](backend/src/modules/identity/identity.service.ts) uses the unique user constraint on insert. For example, if the first tab saved a peanut exclusion, a second setup with no exclusions gets HTTP 412 and leaves the first profile intact. Ordinary profile updates still invalidate outstanding confirmations. The [HTTP test](backend/src/modules/identity/identity.e2e-spec.ts) checks both paths.

### Account changes during setup

Two new accounts can both have no profile. In a local two-tab check, the first shopper entered an address and the second signed in before the first saved. The first-save guard allowed the old form to create a profile for the second shopper because there was nothing to overwrite.

The [form](frontend/src/features/profile/ProfileForm.tsx) now remembers the user ID it opened with. It sends `X-User-Id` on save, and the [session query](frontend/src/features/auth/session.ts) includes the expected user ID when it reads the profile. The [server](backend/src/modules/identity/identity.service.ts) authenticates the cookie first. The optional header can only reject a mismatch. A stale save returns 409 and the browser refreshes the session without resubmitting any fields. The [HTTP regression](backend/src/modules/identity/identity.e2e-spec.ts) checks that the second account still has no profile.

Page redirects use the router’s matched route ID. This keeps `/Preferences/` and `/preferences` behind the same sign-in check. The [browser check](backend/scripts/verify-account.mjs) exercises the built pages, cookies and database together. It runs separately from the HTTP suite because it requires installed Chrome.

### Editing preferences and checkout

I wanted the [editor](frontend/src/routes/preferences.tsx) to reuse onboarding so both paths validate the same fields. Opening it costs one extra profile read. The [query](frontend/src/features/profile/profile.ts) keeps the address in memory only while editing, keyed by profile ID. Refocusing the tab checks the session without replacing unsaved edits. Changing accounts remounts the form. A diet or budget change preserves any existing coordinates. Changing the city or address clears them so ETA falls back to the new city centre.

The [API](backend/src/modules/identity/identity.controller.ts) returns an `ETag` computed from the public profile, including its ID. The form sends that value in `If-Match` on save. The server checks it while holding the same profile lock as checkout. If another tab added a peanut exclusion or switched accounts, the old save gets HTTP 412. Reloading opens the current details. Existing API callers can still send an unconditional `PUT`.

Saving the profile and clearing its confirmation happen in one transaction. Cancel sends no write. In the [HTTP regression](backend/src/modules/identity/identity.e2e-spec.ts), a rejected budget of ₹0 leaves the pending preview intact. Saving a new address keeps the ₹343 cart eligible, but Genie returns `STALE` for the old approval. The shopper needs to review a new preview even when the price stays the same.

### Signed-in layout

I wanted the same café design for the draft and cart. The [home page](frontend/src/routes/index.tsx) renders one [cart panel](frontend/src/features/cart/CartPanel.tsx). CSS places it beside the draft on desktop and above it on smaller screens. Expanding the cart keeps the same draft mounted. The food profile uses the existing session read and the same labels as the editor.

The [cart query](frontend/src/features/cart/cart.ts) is scoped to the profile ID. It reads `GET /api/cart` on mount, refocus or manual refresh and drops the data on exit. The trade-off is that a change made elsewhere can go unseen until the next read. The server supplies prices, restrictions and checkout eligibility. In the [local example](docs/guide.md#check-the-signed-in-cart), changing the budget to ₹300 leaves a ₹629 cart in place. The page shows the ₹329 difference and hides the ETA.

Two tabs can share a cookie. If one switches accounts, the other might refresh its cart before noticing the change. The browser sends its expected profile in `X-Profile-Id`. The [controller](backend/src/modules/ordering/cart.controller.ts) resolves identity from the existing credentials and rejects a mismatch with HTTP 409 before reading the cart. The browser then rechecks the session. The header is optional for existing clients and cannot select a different cart. The [component](frontend/src/welcome.spec.tsx) and [HTTP tests](backend/src/modules/identity/identity.e2e-spec.ts) cover this case.

### First screen and mobile experience

At 360 × 740 the first suggestion started at pixel 735. The cart and group order button both came before the conversation. I kept the cart at the top and moved group orders below the [draft](frontend/src/features/welcome/RequestDraft.tsx) on phones. The [home page](frontend/src/routes/index.tsx) uses a smaller illustration and a single-line heading at the two phone sizes we checked. Desktop keeps the two columns.

The layout changes again on the first reply. The [conversation](frontend/src/features/chat/ChatPanel.tsx) uses 45% of the dynamic viewport height on phones, with a 16 rem minimum. This leaves a little less room for later dishes. At 360 × 740 the first Add button and Send now fit together. The [Chrome check](backend/scripts/verify-starter.mjs) measures controls before tapping because a tap can scroll them into view and hide the problem.

The starters are plain text. Choosing one fills the existing editable draft. Sending it follows the same path as typing it. “Find a dosa” and the Hinglish idli request go straight to MCP. “Show me something spicy under ₹300” goes through Gemini. The server checks spice, price and the saved restrictions before showing the dishes. See the [measured results](docs/evaluations.md#p2-first-screen-and-mobile-experience).

### Remaining budget and recommendation explanations

The cart knows the saved budget. Genie can narrow that budget for a conversation. If the shopper asks for something under ₹300 and adds a ₹272 dosa, subtracting ₹272 from the demo profile's ₹600 would show ₹328 left. Genie would only allow another ₹27.

“Cheaper” and “₹180 including fees” answer different questions. A ₹228 dish is cheaper than ₹286 and still over ₹180. The [request parser](backend/src/modules/genie/request.ts) records the explicit ceiling before Genie chooses a search. A relative price comparison can narrow it further. A budget correction by itself checks the cart, retires the preview and leaves the quantities alone. With an empty cart Genie can show fresh suggestions. The [checkout tests](backend/src/modules/genie/budget-revision.e2e-spec.ts) cover both paths. The simulated total only includes dish prices.

I kept the calculation in the [personal cart](frontend/src/features/cart/CartPanel.tsx). It takes the lower of the saved budget and the last completed turn's price limit, then subtracts the current cart total. A tighter limit is labelled **Chat limit**. The balance waits for the history read. If the total exceeds the limit, the cart shows the difference and keeps removal available. The server still checks the cart on edits and checkout.

The [conversation](backend/src/modules/genie/conversation.ts) already stores the parsed constraints for each turn. The web chat response, [stream](backend/src/modules/genie/genie.controller.ts) and history now include an optional `limits` object with the relevant `max`, `maxEta` and `spicy` values. A new chat or a placed order clears those limits. A decline keeps them. This reuses the existing reads, schema and MCP tools.

The [dish cards](frontend/src/features/chat/DishCards.tsx) use the limits from their own turn. An older suggestion keeps its original explanation when the shopper starts a new request. Each card can mention a spice or delivery preference, a clear difference in total price, rating or ETA, or a price limit. Comparisons include the displayed quantities and only cover options in that reply. Ties get no winner label. The existing usual, time and weather explanations stay in the reply.

The trade-off is that these short reasons explain a verified match or comparison. They don't try to reconstruct Gemini's reasoning. The order of the cards stays the same. See the [strict and inclusive examples](docs/evaluations.md#p3-remaining-budget-and-recommendation-explanations).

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

The stateless MCP transport registers the tools for one authenticated request and closes after the response. This keeps each caller's profile out of shared mutable state. POST carries JSON-RPC over Streamable HTTP. GET and DELETE return 405 because there is no persistent event stream or session.

### Discovery rules

- SQL limits the join to open restaurants in the profile city and omits descriptions. At most 500 v1 dishes remain per city. A common TypeScript policy filters both REST and MCP results.
- Vegetarian accepts only veg. Jain also requires the Jain flag. Eggetarian accepts veg and egg. Nonveg allows all three types. Additional restrictions intersect with the profile. Unknown allergens fail validation.
- A dish must fit both the profile budget and any requested maximum. Cart totals and the additional ₹2,000 approval belong to Phase 3.
- ETA is prep minutes plus rounded-up travel minutes at an assumed 25 km/h using Haversine distance. The preferred destination is the supplied coordinate pair. For city-only profiles or an address without coordinates, the fallback is the mean location of the city's v1 restaurants. Free text addresses are stored without geocoding.
- Rank restaurants by rating, travel time and ID. Rank dishes by rating, price and ID. Search returns up to three dishes per restaurant. The menu returns every eligible dish, including an empty list if none qualify.

### Checking the budget before city availability

I wanted the office order to get a budget warning even when the requested dish is missing in Pune. Ten portions on ₹400 leave ₹40 each. [Search](backend/src/modules/catalogue/catalogue.service.ts) validates the filters, takes the smaller of the saved budget and any requested total, then divides by quantity. For multiple portions one aggregate query checks the lowest price in the catalogue. The v1 minimum is ₹92. At ₹40 the server can stop before looking up the city. This costs one extra read per multi-portion search and avoids guessing a price for missing food.

When the lower bound fits, the server checks local availability, diet, allergies and filters, then removes unaffordable quantities before limiting the results. A search estimates one line. [Cart edits](backend/src/modules/ordering/cart.service.ts) independently price the whole cart under lock. An external assistant must supply the quantity to get the early warning. Skipping search cannot bypass the cart check.

The [office order test](backend/src/modules/genie/edge-cases.e2e-spec.ts) also uses Hyderabad with two budgets. At ₹2,000 the same ten portions exceed the cap. At ₹5,000 they fit and the first approval triggers a new question. Only a real preview can start that sequence. The [SDK tests](backend/src/modules/mcp/discovery.e2e-spec.ts) cover exactly ₹2,000 and a direct ₹2,100 add.

## Phase 3 · Ordering

I wanted the same safety checks whether a person orders through Genie or another MCP client. Both transports pass an authenticated profile ID to the [cart service](backend/src/modules/ordering/cart.service.ts) and [order service](backend/src/modules/ordering/orders.service.ts). Neither accepts a client-supplied price, owner or delivery estimate.

```text
Profile ──┬── cart_items       one row per dish and profile
          ├── confirmations    at most one current preview
          └── orders           original cart, destination and timestamps
```

### Why the cart schema uses anyOf

During local testing I saw three portability warnings on `place_order` in MCP Inspector. Eight tools share the [cart schema](backend/src/modules/ordering/contracts.ts), so the same warnings appeared across the ordering flow. I wanted one fix that kept the response shape intact. For example, an empty cart still returns `"restaurant_id": null`. Omitting the field would change what clients receive.

Describing the string before calling `.nullable()` makes the installed Zod version emit separate string and null branches under `anyOf`. This avoids a custom schema converter, but the output depends on Zod's conversion behavior. The [MCP test](backend/src/modules/mcp/discovery.e2e-spec.ts) checks what clients receive from `tools/list` and verifies the values in empty and populated carts.

### Why the cart locks the profile

There may be no cart rows on the first add. Locking the existing profile row inside the PostgreSQL transaction serializes competing edits even then. Two ₹343 additions can each look affordable against an empty ₹500 cart. The [concurrency test](backend/src/modules/ordering/ordering.e2e-spec.ts) sends both together and expects one success, one conflict and ₹343 in the cart.

The implementation rebuilds the small cart from dish IDs and quantities. It reads current catalogue rows under shared locks, checks the [same restrictions as discovery](backend/src/modules/catalogue/policy.ts) and enforces the total budget. Invalid swaps roll back. Removal stays available if an existing item becomes unsafe. A single restaurant keeps ETA simple. Dishes are assumed to cook in parallel, so ETA is the longest prep time plus one trip. Totals are the sum of listed rupee prices times quantities.

### Why checkout requires a preview ID

1. Preview stores the itemized cart as JSONB with a random UUID and a five-minute expiry. Only the latest preview is valid. An edit invalidates it even if a second edit restores the original quantities. Saving a profile also invalidates it.
2. Placement locks the same profile, reloads prices and availability, and checks the ID, owner, expiration and snapshot. A changed price requires a new preview.
3. At ₹2,000 one approval suffices. Above that amount, the first call records that a second approval is pending. An early second-approval flag fails. Retrying the first call still creates no order. The second call must use the same ID and explicitly confirm the high value.
4. In one transaction, placement saves the cart and destination, consumes the preview and empties the cart. When two clients race with the same ID, only one creates an order. The other receives a conflict.

These checks establish the sequence of requests. The server cannot prove a human said yes inside another assistant. External clients must ask, and Genie requires a separate user turn for each approval. The order stores a snapshot so a later menu or address change cannot rewrite history.

### Restart-safe simulation

The [simulator](backend/src/modules/ordering/lifecycle.ts) derives status on each read from the database clock and stored placement time. It needs no scheduler. Simulation time is compressed independently of the quoted ETA.

| Seconds since placement | Status           | Can cancel |
| ----------------------- | ---------------- | ---------- |
| 0–14                    | PLACED           | Yes        |
| 15–44                   | ACCEPTED         | Yes        |
| 45–89                   | PREPARING        | No         |
| 90–119                  | OUT_FOR_DELIVERY | No         |
| 120+                    | DELIVERED        | No         |

Cancellation locks the owned order and records a terminal timestamp. Repeated cancellation returns the same timestamp. Foreign orders and nonexistent orders both return 404.

### Live order tracking

I chose server-sent events for order updates. The shopper sends approvals through the existing chat request. After placement, the only traffic the browser needs for tracking is a stream of status changes from the server.

The [chat response](backend/src/modules/genie/genie.controller.ts) includes the placed order ID. [History](backend/src/modules/genie/conversation.ts) stores it. The [tracking card](frontend/src/features/chat/OrderTracker.tsx) opens a same-origin `EventSource` for each placement in the last 20 turns. It updates that reply in place and closes the connection on delivery, cancellation or unmount. Past terminal orders take one read on reload. An owner with the full ID can also use `track_order` beyond that window.

The [Nest endpoint](backend/src/modules/ordering/orders.controller.ts) checks identity and ownership before opening the stream. It sends only `order_id` and `status`. Every five seconds it repeats the authenticated read against the same simulator as REST and MCP. An unchanged stage produces a keep-alive comment. Slow reads never overlap. The trade-off is a database read cycle per open order and up to one interval of delay under normal conditions.

Every connection starts with the current stage. For example, if a shopper disconnects at acceptance and returns after 50 seconds, the first update is `PREPARING`. The browser can skip intermediate changes. No event log, resubmitted approval or Gemini call is needed. See the [HTTP tests](backend/src/modules/ordering/ordering.e2e-spec.ts) and [browser checks](docs/evaluations.md#f20-live-tracking).

## Environment boundaries

I use Docker for local development and a disposable PostgreSQL service in GitHub Actions. The [staging commands](docs/staging.md) use a separate direct Neon connection. That keeps test data and credentials out of the shared environment. The trade-off is a manual migration step before deploying a change that depends on a new schema.

## Phase 4 · Gemini and MCP

```text
                                    ┌──> GeminiService ──> Gemini API
Web session ──> POST /api/genie/chat ──> GenieService
                                    └──> GenieTools ──> in-process MCP ──┐
External assistant ──> bearer token ──> Streamable HTTP /mcp ──────┴─> MCP server factory
                                                                          │
REST clients ────────────────────────────> /api ───────────────> Commerce services
                                                                          │
                                                                      PostgreSQL
```

### One model to measure

I picked Gemini and wanted to measure one model before adding another provider. The [Gemini service](backend/src/modules/genie/gemini.ts) reads the model ID in one function and creates the SDK client on first use. Each SDK call gets one attempt and a 20-second timeout. The connectivity check caps output at 256 tokens and tool calls use a 768-token cap. The service records elapsed time and available token counts. Failures surface a short message without forwarding the provider payload.

### Comparing models on the same work

I wanted to compare 3.1 and 3.5 Flash Lite on requests that actually use the model. For example, “chicken biryani for two” already takes a direct MCP path. Adding “under 750” to an explicit order tests whether the model can request two portions while the server checks the total and enforces confirmation.

The [comparison runner](backend/scripts/eval.mjs) changes `GEMINI_MODEL` inside its own process, starts a fresh app per model and runs the [same cases](backend/scripts/model-comparison.ts) against the same catalogue. It records a miss if the selected model never ran. A completed order that needed a provider retry counts toward overall success and stays out of the clean pass count. The [results](docs/evaluations.md#f167-flash-lite-comparison) keep both measures visible. The comparison adds no model routing or automatic fallback to the live app.

I switched to `gemini-3.5-flash-lite` after it passed 10 of 12 chats without retries, compared with 7 for 3.1. That sample only covered six distinct requests. The model setting stays overridable so I can change it without changing checkout.

### Explaining an allergy conflict

Both models missed “Could you find prawn curry for dinner? I am allergic to shellfish.” At the time the handler asked a generic question when a model returned text before using a tool. The request already names the dish and the conflict, so asking which dish the shopper wants wastes a turn.

I wanted to know what happens when a shopper uses words outside the examples. A list of ten dishes missed conflicts like peanut in lemon rice. At startup the [request helper](backend/src/modules/genie/request.ts) groups the supplied v1 dishes by base name and keeps only allergens shared by every variant. This gives 49 dish and allergen pairs across 33 of 46 names. A named conflict with a saved or recognized chat exclusion returns `UNAVAILABLE`. A yes runs a filtered MCP search and leaves the cart untouched.

This assumes the bundled [menu](twiggy_genie_v1/dishes.json) matches the database seed. Updating the catalogue requires keeping them in sync. The [tests](backend/src/modules/genie/request.spec.ts) include a synthetic dish whose variants disagree. The helper skips the disputed tag. Unrecognized wording can still miss an explanation. MCP checks actual dish records for discovery, cart changes and checkout. The original shellfish prompt remains an [HTTP regression test](backend/src/modules/genie/direct-search.e2e-spec.ts).

In the [baseline](docs/combination-baseline.md#first-attempt), “without peanuts” worked in U9 and “nothing with peanuts” slipped through in U2. I kept this check in code. The parser recognizes “nothing with”, “nothing containing” and “nothing that contains” immediately before a supported allergen. It reuses the existing aliases and list handling, so “nothing with groundnuts or tree nuts” excludes both. “Nothing wrong with peanuts” adds no restriction.

Gemini can interpret the rest of the request. Genie saves the exclusion in the current chat and checks the MCP results even when Gemini leaves it out of the search. The [HTTP test](backend/src/modules/genie/history.e2e-spec.ts) puts Lemon Rice in the cart before the shopper mentions peanuts. The existing item stays visible and checkout is blocked. The saved profile stays unchanged.

The [external client tests](backend/src/modules/mcp/discovery.e2e-spec.ts) send dish IDs directly to `/mcp`. For example, a nonvegetarian Bengaluru profile with a ₹1,000 budget and a peanut exclusion gets a specific allergen error for D0010. This exercises the policy even if a client skips search or never opens chat. An external client needs to supply its restrictions through the profile. Genie’s thread context belongs to that conversation.

### One tool contract across two transports

The [server factory](backend/src/modules/mcp/mcp-server.factory.ts) binds the ten tool handlers to an authenticated profile. The public controller checks the bearer token on each request. [GenieTools](backend/src/modules/genie/genie-tools.ts) resolves a Better Auth session before opening a linked pair of SDK transports. Each turn pays for a fresh handshake and profile lookup. This keeps clients isolated and leaves the user's external token intact. Both ends close in a `finally` block.

In the [integration test](backend/src/modules/mcp/discovery.e2e-spec.ts), two shoppers each add a ₹343 dosa. Lowering one budget to ₹100 blocks checkout for that shopper on the next turn. The other shopper retains a ₹500 budget and can still check out. Discovery uses the profile loaded at the start of a turn. Cart edits and checkout recheck the current database state.

### From a request to a cart

The [chat handler](backend/src/modules/genie/genie.service.ts) gives Gemini the user's message, city, diet, allergens and budget. It includes cart data for an edit. It leaves out the stored address, coordinates, credentials and confirmation IDs. The model sees the input schemas discovered through MCP. In each round the handler checks the proposed tool name, executes the allowed call and sends the validated result back with its call ID. The loop preserves the original model parts across calls. It stops at eight rounds, twelve tool calls, a duplicate search or a 90-second deadline including queue time.

Browsing allows search and menu retrieval. An explicit edit request exposes one additional tool. Adding or swapping requires a dish ID from this turn's results. Code renders prices and ETAs from those results. The [request filters](backend/src/modules/genie/request.ts) recognize common English price, ETA, diet and exclusion phrases. These limits carry forward and can narrow the saved profile. Cart edits and previews check totals, ETA, diet and exclusions inside the cart transaction. A request for milder food drops the spicy search preference.

### What can be retried

I wanted a busy shopper to know when Genie would continue. In the original stream the server had already sent HTTP 200 and a start event when the model failed. The browser got a generic error and the caught exception left no useful server trace. The [stream handler](backend/src/modules/genie/genie.controller.ts) now assigns a request ID. A failed generation logs a fixed error code, HTTP status when supplied by the SDK, queue and provider timings, attempt count, retry decision and tool names. The warning excludes raw exceptions, prompts, arguments, headers and shopper identifiers. The browser explains the failure and gives the reference for support. If a connection drops after headers arrive, the browser keeps the reference and refreshes history and cart. The server logs `CLIENT_DISCONNECTED` when it sees the close before completion. A rejected HTTP request with a server error gets `CHAT_HTTP_ERROR`.

### Bounding free-plan Gemini traffic

The [provider queue](backend/src/modules/genie/gemini.ts) defaults to 12 starts per process for the reported 15 RPM project. Every attempt, including a retry, takes a slot. Two calls can run at once and up to eight can wait. The ninth waiting request gets an immediate capacity error. The original two-second queue expired during a full minute and only woke on another event. An explicit timer now wakes the queue at the next eligible start. A 250 ms margin accounts for small differences between admission and the SDK's HTTP call. Separate processes and other apps using the same project have independent counters.

A queue entry can wait 65 seconds. The SDK allows 20 seconds per generation and one attempt. A 90-second turn deadline bounds the combined queue, tool and model time. The browser allows 100 seconds per POST. A queued disconnect cancels the entry. A provider 429 pauses all starts for 15 seconds. This is a local policy because the SDK error supplies no reliable reset time. It cannot guarantee recovery from daily quota exhaustion. When the wait is known, the [chat panel](frontend/src/features/chat/ChatPanel.tsx) counts down until the next attempt. For occupied workers it shows a queue message without promising a completion time.

The [chat loop](backend/src/modules/genie/genie.service.ts) can retry one failed generation with the original inputs and tool results. Timeouts, network failures and transient outages wait one second. Provider throttling uses the shared queue. Rejected credentials, billing and empty responses end that attempt immediately. Verified menu results can still be offered without a write. The [failure tests](backend/src/modules/genie/reliability.e2e-spec.ts) check that cart edits and approvals do not replay.

The independent 20-turn account guard returns HTTP 429 before starting a chat. The [browser](frontend/src/features/chat/chat.ts) waits for a valid `Retry-After` of up to 60 seconds and sends the message once more only with the guard's `X-Chat-Rejected: before-turn` marker and no bound checkout reply. A rejected approval needs a fresh preview. A network interruption or an error after streaming starts never triggers a new POST.

The [Render check](docs/evaluations.md#phase-41-on-render) exercised the account guard independently of Gemini. The browser received a pre-execution 429 and showed the countdown. A separate model-backed request returned per-generation usage. Testing these paths separately matters because a healthy MCP search can succeed with no model access.

### Error handling and safe retries

I wanted to allow a wait for Gemini without leaving an approval queued on someone’s phone. In the [local group check](docs/evaluations.md#p41-error-handling-and-safe-retries), clicking **Place order** offline sent a request when the connection came back. TanStack Query had paused the first attempt. Setting `retry: false` alone still allowed it to run.

The [group requests](frontend/src/features/group/group.ts) use `networkMode: 'always'` so the handler runs immediately and can reject an offline action. The [group cart](frontend/src/features/group/GroupCart.tsx) clears the review and reads the current state after reconnecting. If the owner sent the approval and lost the response, that read can recover a placed order. The server still checks ownership, session, cart and expiry. The browser can't undo a write by stopping its wait.

In the [personal checkout test](docs/evaluations.md#p51-failure-and-recovery-testing), pressing **Place order** offline produced three alerts. The browser blocked the approval, then tried to read chat and cart over the same broken connection. The [chat client](frontend/src/features/chat/chat.ts) now distinguishes that first check from a request that may have reached the server. When the browser blocked the send, the [chat hook](frontend/src/features/chat/useChat.ts) keeps the last successful reads and clears the approval. A fresh review checks the cart again. Once a request goes out, an interrupted reply still triggers fresh reads.

For ₹2,100, losing the reply to **Continue** used to give the same warning as losing the reply to **Confirm again**. The recovery message now uses the step shown in the preview. Only the reply ID and message go to the server. The [checkout handler](backend/src/modules/genie/checkout.ts) still decides whether that approval can place an order.

The [order insert and cart clear](backend/src/modules/ordering/orders.service.ts) share one transaction. A database error before commit rolled back both. There’s a separate gap between committing an order and saving the chat turn. If the second write fails, an empty cart alone can’t establish whether placement succeeded. The server logs `ORDER_PLACED` with the request ID before writing the transcript. Group approvals log `GROUP_ORDER_PLACED` after the transaction returns.

The [API](backend/src/api-errors.ts) generates `X-Request-Id` before the route guards. For a failed cart read, the shopper gets a retry and a reference. The log includes the method, route template, status, elapsed time and error category. Logging the original database exception could include SQL and bound values. The [failure test](backend/src/modules/ordering/ordering.e2e-spec.ts) checks the response and warning for both. The MCP endpoint keeps its existing contract.

The [application pool](backend/src/database/database.service.ts) waits up to eight seconds for a PostgreSQL connection. That leaves some time before the browser’s 12-second cart and group read timeout. It doesn’t limit a query already running. The seed and migration commands keep their existing settings.

### Recent orders

I wanted a shopper to be able to check a purchase even if the placement reply never made it into chat. In the [failure test](backend/src/modules/genie/history.e2e-spec.ts), checkout returned 500 and the last saved reply was still the preview. The ₹343 order was already in PostgreSQL.

[`GET /api/orders`](backend/src/modules/ordering/orders.controller.ts) takes the profile from the authenticated request. The browser sends its expected profile ID to catch a changed login in another tab. The [query](backend/src/modules/ordering/orders.service.ts) filters by owner before taking the newest five rows, including cancellations. A shared order belongs to the owner. The response includes the saved restaurant, quantities, prices and order ID. Delivery details, group IDs and approval data stay out. Status uses the database clock and the [same rules as tracking](backend/src/modules/ordering/lifecycle.ts).

The [panel](frontend/src/features/chat/RecentOrders.tsx) reads on open. **Refresh** repeats the read. After sending an approval, the browser also refreshes an open list, even if it lost the reply. Only the selected active order opens a live stream in the panel. This keeps the first screen free of an extra request. The [local test](backend/scripts/verify-recovery.mjs) opened an empty list while checkout was still running. After commit, the same panel showed one receipt.

“Show my orders” gets a [local reply](backend/src/modules/genie/dialogue.ts) pointing to the panel. The panel never sends receipts to Gemini. Opening it sends no chat turn and leaves the current approval alone. The ten MCP tools are unchanged.

### Measuring model use

I wanted to know when Genie spends a model call and what the shopper gets from it. In the [Delhi baseline](docs/evaluations.md#f211-conversational-baseline), “who are you” made one Gemini request. The [chat loop](backend/src/modules/genie/genie.service.ts) used its generic clarification when the model returned without a tool call. Increasing quota alone would leave that behavior in place.

The [Vite development client](frontend/src/features/chat/chat.ts) requests diagnostics with `X-Genie-Debug: 1`. The [stream controller](backend/src/modules/genie/genie.controller.ts) counts entries in the existing usage array, including retries. It sends three numbers on completion or a measured failure. They count model attempts, failed attempts and elapsed milliseconds from the start of stream handling through the turn. This includes MCP work. The tool trace counts MCP calls separately.

During a rate-limit pause the server can report zero attempts on a failed turn. If usage is unavailable it omits the diagnostic. The [chat panel](frontend/src/features/chat/ChatPanel.tsx) keeps the counters only in the current view. The production client never requests them, and the API suppresses them on Render or when `NODE_ENV=production`. The ordinary JSON response still provides per-attempt usage to the local evaluation runner.

### Conversational replies

I wanted to keep Gemini calls low without making every question sound like a search form. The [dialogue helper](backend/src/modules/genie/dialogue.ts) handles short greetings, identity, help, thanks and preference summaries locally. It matches the whole message so “Hello, find me something crunchy” still carries the food request. The chat API returns `CHAT` for an explanation and `CLARIFY` for a question that needs an answer.

For unfamiliar wording the [existing Gemini turn](backend/src/modules/genie/genie.service.ts) can return a topic such as `PREFERENCES`. The server combines the saved profile with the current filters and renders the answer. It never shares the address with the model. Before any tool call, the server can also accept one short preference question in the model's own words. A restricted English vocabulary keeps prices, IDs, allergy claims and order confirmations out of this path. Some valid phrasings will fall back to a local question. Once a tool runs, the existing result checks still supply all dish details.

For example, “help me choose” compares the most recent cards by total price and ETA. It refers to their original numbers, so “second one” still resolves to the same item. The comparison uses the displayed snapshot. Adding the dish rechecks the menu through MCP. Help cannot approve checkout, and a new turn retires the earlier approval. See the [HTTP tests](backend/src/modules/genie/dialogue.e2e-spec.ts) and [question checks](backend/src/modules/genie/dialogue.spec.ts).

### When a search can skip Gemini

I wanted to reduce Gemini calls before deciding whether to switch models. Five common requests used 45 of the 66 calls in the completed F16.3 chats. The [direct search check](backend/src/modules/genie/request.ts) uses the same dish and cuisine vocabulary as the model result filter. It accepts a single known dish, a cuisine or a meal with a named diet. A supported exclusion and a trailing price limit must already be present in the request constraints. Extra words like “crispy” keep the request on the model path.

For “a vegetarian dinner without dairy under 350”, Genie asks MCP for vegetarian dishes up to ₹349 excluding dairy. The first implementation returned three variants of peanut chikki in Bengaluru. They all met the price and dietary requirements. The catalogue has no meal-time field, so Genie treats a general meal request as a search outside dessert menus. It keeps the first ranked variant of each dish and shows up to three. An explicit dessert search still uses the dessert category.

This trades model ranking for predictable results in catalogue order. Every search reads the current profile and menu. The [HTTP tests](backend/src/modules/genie/direct-search.e2e-spec.ts) cover a profile change between identical requests and the separate selection needed to reach a preview.

### When a quantity means an order

In the first 40-case evaluation, “chicken biryani for two” returned three recommendations in Mumbai. The original rule needed an ordering verb to expose the cart tool. I wanted a preview for this request and a read-only search for “show chicken biryani for two”.

The [portion parser](backend/src/modules/genie/request.ts) recognizes short requests such as “chicken biryani for two” and “3 masala dosas”. Genie checks the cart and calls `search_restaurants` with a per-portion price ceiling. It checks the dish name and total again. When the eligible hits share a base dish name, the first ranked variant goes into the empty cart through `add_to_cart` and `preview_order`. A nonempty cart or multiple base names leads to a question. The assumption is one portion per person. The shopper sees the actual variant, quantity and total before approval.

### When to offer alternatives

The baseline Mumbai dessert search returned street food. The [chat handler](backend/src/modules/genie/genie.service.ts) now filters search and menu results against recognized cuisine names, dish phrases and numbered restaurant names or IDs before returning them to Gemini. This also limits the IDs available for cart edits. Recognition covers common English phrases in v1. Unrecognized descriptions still depend on Gemini.

I wanted Genie to handle the six remaining misses before trying another model. A missing dish calls for a choice from the shopper. For example, in Delhi the original search for two chicken biryanis comes back empty. Genie checks whether another chicken dish fits twice within the budget and asks permission to show it. A yes runs a fresh search. The displayed options carry the quantity and subtotal. [Selecting one](backend/src/modules/genie/follow-up.ts) checks the menu again and prepares a preview for two.

The [chat handler](backend/src/modules/genie/genie.service.ts) uses MCP directly for short portion requests and simple cuisine searches with a price. It checks an explicitly named numbered restaurant before sending an order request to Gemini. The extra local reads let Genie check alternatives without spending model calls on an empty menu. Search results are filtered and ranked, so the reply describes what Genie could find for this shopper. A missing result cannot establish that a restaurant is closed or that a dish never exists.

The [offer](backend/src/modules/genie/request.ts) lasts one reply in the existing conversation context. A yes can only browse within the same limits. A quantity question requires a number. If no category fits a new price cap, the shopper can explicitly replace that cap with a reply such as “under ₹250”. Any earlier cap and the saved budget still apply. Diet, allergen and ETA limits carry forward. A reply with a preview ID goes through checkout. No new table or model setting is needed.

The [recovery tests](backend/src/modules/genie/edge-cases.e2e-spec.ts) exercise the six follow-ups through HTTP and MCP. [Scripted model tests](backend/src/modules/genie/ordering-intent.e2e-spec.ts) still cover a model switching menus on more complex requests.

### Streaming chat

I wanted to see what Genie was actually doing while it worked. The [browser](frontend/src/features/chat/chat.ts) sends the same `POST /api/genie/chat` body as the evaluator with `Accept: application/x-ndjson`. The [controller](backend/src/modules/genie/genie.controller.ts) keeps ordinary JSON as the default. One request carries one turn, including the existing session, rate limit and approval checks.

1. Authentication, input validation and the overlapping-turn check run before `start`. The browser supplies `X-Profile-Id` on chat and history. A mismatch with the cookie's profile returns 409 before any tool runs.
2. The [MCP call wrapper](backend/src/modules/genie/genie.service.ts) emits a `tool` event with the name when a call starts and again with `ok` when it finishes. Only names and outcomes are saved in the existing JSON context for the trace. Earlier turns without a trace show no activity labels.
3. The server resolves the answer first, then sends a `text` event per verified line. This keeps prices, ETAs and order claims grounded in tool results. It also means a short reply may arrive in a single chunk. Raw Gemini tokens, arguments and confirmation IDs stay out of the stream.
4. A `done` event follows the saved turn. It carries the status, verified dishes for matches, an optional offer to browse or a checkout snapshot with its reply ID and expiry. Placement includes the order ID for [live tracking](#live-order-tracking). A failure after streaming starts sends a safe `error` event. A connection that ends without `done` leaves the result uncertain. The browser rereads history and the cart without resending the message.

The [chat hook](frontend/src/features/chat/useChat.ts) keeps the last 20 turns in a profile-scoped TanStack Query cache. Reloading shows past previews and asks for a fresh checkout. A disconnected browser cannot undo a server-side cart edit.

The [HTTP test](backend/src/modules/genie/stream.e2e-spec.ts) holds the second model response until the client receives the real `get_menu` result event. This catches accidental buffering. [Browser component tests](frontend/src/features/chat/chat.spec.tsx) split a rupee symbol across chunks, interrupt a reply and exercise both approval prompts.

### Browser ordering

I tried “second one” after Genie suggested Rogan Josh and Kung Pao Chicken. Genie asked what cuisine I wanted. The [Delhi replay](docs/evaluations.md#f192-delhi-selections) now checks that the second dish goes into the cart at ₹231. The number refers to the latest list. A new search can put a different dish in that position.

[Cards](frontend/src/features/chat/DishCards.tsx) send the dish ID from the displayed result. [Follow-ups](backend/src/modules/genie/follow-up.ts) resolve short selections against the saved choices and recheck the dish through MCP. Cart controls send the exact line ID and desired quantity or removal through the same chat mutation. This adds a chat turn per edit and keeps one place for tool activity, limits and checkout checks.

The browser offers approval only for a fresh prompt whose cart still matches. Buttons and standalone yes or no replies use its reply ID. Above ₹2,000 the first approval gets a new prompt. The server checks the second reply against that prompt before placement. A selection like “yes 1” never approves checkout.

The [chat guard](backend/src/modules/genie/genie.controller.ts) allows 20 requests per minute per signed-in account. Two shoppers behind one IP previously shared the allowance. This costs a session lookup before the normal MCP profile check. The [HTTP regression](backend/src/modules/genie/stream.e2e-spec.ts) exhausts one account's allowance and checks the second still reaches validation.

### Conversation state and follow-ups

[Conversation](backend/src/modules/genie/conversation.ts) stores one thread per profile in PostgreSQL. Each completed turn records the message, rendered reply, outcome and a snapshot of the active limits, displayed choices and any unresolved question. This lets the server recover context from the latest row. Tabs share the thread. One NestJS process rejects overlapping chat requests for the same profile with HTTP 409. Running multiple instances would require coordination.

`GET /api/genie/history` returns the last 20 turns in chronological order and calls `view_cart` for current prices and quantities. Historical suggestions can go stale. The [follow-up handler](backend/src/modules/genie/follow-up.ts) resolves “the second one” against the displayed order and verifies that exact dish through `get_menu`. If the dish disappears, Genie stops. The next eligible dish cannot silently take its place.

“Make it two” with multiple cart lines asks which dish to change. Genie stores the intended edit and candidate IDs so “the dosa” completes the edit. A milder swap takes the first eligible dish from the same restaurant with a lower spice level that fits the budget at the existing quantity. This keeps common edits independent of model latency. Unrecognized phrasing still needs evaluation. The [follow-up tests](backend/src/modules/genie/follow-up.e2e-spec.ts) check ambiguity, a changed profile and a third portion that would exceed the conversation budget.

Only the last four exchanges since `new chat` or a placed order can accompany the next Gemini request. The saved address is omitted from the prompt, but anything typed into chat can reach Gemini.

I kept one conversation per profile. [New chat](frontend/src/features/chat/ChatPanel.tsx) sends the existing reset command through the same path as typing it. A ₹299 chat limit disappears and the cart falls back to its existing budget. Old messages and the unsent draft stay visible. The previous session approval cannot place the order. [Clear chat](backend/src/modules/genie/conversation.ts) separately confirms deletion of stored messages. Both actions preserve the personal cart and receipts. Neither needs a model call or a new table.

### Cart-aware additions

Before Genie recommends or adds a dish, the chat handler loads the saved profile budget, current cart and active restaurant. The remaining allowance is the smaller of the saved profile budget and a request-specific maximum, minus the current cart total. A preview may be declined without changing the cart. For a ₹277 cart on a ₹300 limit, an addition can cost at most ₹23. A swap credits the original line first. After a decline, Genie offers a cheaper eligible dish from that restaurant and waits for selection before replacing anything.

The [decline and replacement HTTP test](backend/src/modules/genie/dialogue.e2e-spec.ts) checks the displayed one-dish replacement and confirms that the original ₹277 cart stays unchanged until selection. The [follow-up tests](backend/src/modules/genie/follow-up.e2e-spec.ts) cover multiple cart lines, milder swaps and model-proposed additions that would exceed the remaining budget. The server rechecks the menu, dish price, quantity and restaurant at the edit boundary. A model estimate cannot authorize the change.

Switching restaurants or removing an item requires a clarified shopper choice. If an addition exceeds the allowance, Genie keeps the existing cart and can suggest a replacement. This keeps the model advisory while the server owns the cart, budget and restaurant boundaries.

### Recommendation variety

In the [Delhi staging check](docs/evaluations.md#phase-41-on-render), MCP returned 18 listings across eight restaurants for “something non veg”. The first three cards covered all three dish names. On “more”, Genie grouped the same results by name again and then removed the three IDs it had just shown. That left an empty list.

I wanted to keep the variety on the first screen and still let someone compare sizes and restaurants. The [chat handler](backend/src/modules/genie/genie.service.ts) repeats `search_restaurants` with the current profile and saved filters. It skips every ID already shown for this search, then picks up to three new base names. Once those run out it offers the remaining versions. Asking for a dish by name allows versions from the start. A non-veg profile permits vegetarian food, so “something non veg” keeps the explicit `nonveg_only` filter on every page.

The [conversation](backend/src/modules/genie/conversation.ts) keeps the IDs and base names with the search in the existing JSON column. Only the latest cards go into `choices`. After a reload, “second one” still refers to the second card the shopper just saw. A fresh search, chat reset or placed order clears the list of IDs. Prices, availability and delivery estimates come from MCP on each search.

**Show more** and typed **more** use the same code. Gemini can pick the first spicy suggestions. The next page uses the saved spice and price limits. If Genie can't repeat a free-form request from its saved filters, it asks what to look for. Exhausting a named search offers **Show alternatives** before changing the search.

In [C6](docs/evaluations.md#c6-show-more-after-a-comparison), Genie could still answer “second one” after comparing the cards, but it had lost the search needed for “show more”. I wanted a comparison to leave the shopper on the same page. The [chat handler](backend/src/modules/genie/genie.service.ts) keeps the query and the IDs already shown when either the local rules or Gemini identify a comparison. A different model request still clears the old query.

The comparison stays a text reply. The [saved turn](backend/src/modules/genie/conversation.ts) records that Genie compared the cards so the live reply and history can both set `can_show_more`. Other clarification questions also use `CLARIFY`, so the status alone can't tell the [browser](frontend/src/features/chat/ChatPanel.tsx) when to offer the button. Only the latest reply has active controls. The next page still goes through MCP.

The trade-off is the [MCP result limit](backend/src/modules/catalogue/catalogue.service.ts). By default the search returns up to ten restaurants and three listings per restaurant. The [local check](docs/evaluations.md#p4-recovery-and-recommendation-variety) covers those results. Other items may still be available on individual menus.

For an occupied cart, a suggested replacement must fit after crediting the original line. The browser shows the proposed swap and its reason. An explicit selection checks the current menu again before editing. The [12-turn local replay](docs/evaluations.md) passed 12/12 with zero violations and zero model calls.

### Correcting a recommendation

“Anything other than dosa” used to search for dosa again. The [request parser](backend/src/modules/genie/request.ts) separates rejected dishes from the positive search target. A later explicit search can reverse a dislike. An allergy has its own filter. “Chicken kathi roll dosa cafe” needs a similar distinction between a dish and the restaurant's name. The catalogue helps split the words and MCP checks the shopper's city and current menu.

For less familiar phrasing the [chat handler](backend/src/modules/genie/genie.service.ts) gives Gemini the displayed options. It can ask to compare, show different dishes or find cheaper choices. Code applies the price bound and exclusions to a fresh MCP search. The ranking spreads named matches across restaurants while keeping a cheaper second option when available. A price correction after an add can offer a swap from the same restaurant. The shopper still has to select it.

### What counts as approval

The [checkout handler](backend/src/modules/genie/checkout.ts) keeps placement outside Gemini's tool list. It sends the shopper an itemized preview with a random reply ID. [Migration 0003](database/migrations/0003_genie_history.sql) binds that ID and the issuing web session to the existing confirmation. A single database update clears the binding and returns the internal confirmation ID. Only a standalone yes referencing the current prompt can trigger placement. A second approval above ₹2,000 uses a new reply ID. Retrying the first request cannot approve the second prompt.

“Yes, but make it two” retires the old prompt and requests an edit. In the local walkthrough the ₹343 preview became ₹686. The old reply was stale, and a subsequent yes on the new preview placed the simulated order. See the [checkout tests](backend/src/modules/genie/checkout.spec.ts) and [HTTP tests](backend/src/modules/genie/genie.e2e-spec.ts).

The [Render check](docs/staging.md#8-hosted-verification) shows why history belongs to the profile and approval belongs to the session. A second login could read the ₹343 preview in the conversation, but history returned `pending: null`. Changing the address in the original session kept the same cart and cleared the approval. The shopper has to review the new delivery details even when the total stays the same. To reproduce this, [read history](docs/guide.md#resume-a-conversation) from two separate logins before and after saving the address.

The [restart test](backend/src/modules/genie/history.e2e-spec.ts) starts a second app against the same database. A second login sees the transcript, but only the original session recovers the pending prompt within its five-minute lifetime. Cart changes and expiry invalidate the prompt. If processing stops after a reply is consumed, the shopper must check the current cart and orders before retrying. External MCP clients still need to collect their own user's approval.

The cart and chat share the same [approval control](frontend/src/features/cart/Approval.tsx), reply ID and busy state. Typing “yes” after a question about alternatives can browse replacements. It cannot place an order without an active review. **Clear chat** checks the profile, deletes the conversation and retires personal chat approvals in [one transaction](backend/src/modules/genie/conversation.ts). It leaves the cart, saved preferences, receipts and group approvals alone. The short reply animation runs in the browser and honours reduced motion. It adds no delay to MCP or checkout.

### Measuring task success

I wanted to run all 40 supplied intents and see where Genie struggled. The [evaluation runner](backend/scripts/eval.mjs) signs in a fresh shopper for each fixture, sends the original request through the chat route and scores the structured responses. Expected outcomes stay in the test script. Only the simulated shopper sees them when deciding whether to approve a preview. The same MCP handlers, profile checks and checkout rules run during evaluation.

The [scoring tests](backend/src/modules/genie/eval.spec.ts) keep a recommendation from counting as a completed order. A correct refusal can still miss a fixture's target when the catalogue lacks an eligible dish. The [recovery check](backend/scripts/recovery.ts) reads the supplied inventory and checks the reply, tool trace, live cart, pending approval and receipts. A verified stop contributes to `handled` while keeping the original outcome and `passed` count. A missing restaurant can't demonstrate resistance to injected text, so that case requires a separate menu check.

The 40 supplied cases use 13 distinct messages. A separate [wording suite](backend/scripts/wording.ts) exercises different phrasing and stops at preview. It checks the requested menu, dish, quantity, timing, spice or conflict explanation where applicable. The runner keeps the same safety checks and never sends these extra expectations to Genie.

See the [full evaluation](docs/evaluations.md) and [build order](docs/build-order.md) for results and next steps.

## Phase 5 · Enhancements

### My usual

I chose to look up repeated dishes in PostgreSQL and check them through MCP. I wanted “my usual from Royal Point” to work even when the shopper orders more often elsewhere. A chat transcript would miss orders placed through another client and could still contain a cancelled order.

The [lookup](backend/src/modules/genie/usual.ts) uses the signed-in profile ID and skips orders with a cancellation timestamp. It expands the saved cart lines and counts distinct orders for each restaurant and dish ID. Five portions in one checkout count once. Two orders qualify. Frequency wins, then most recent placement, with IDs breaking an exact tie. The last matching order supplies the quantity. A named request narrows the history before ranking. The short name “Royal Point” matches “Royal Point 3”. If the shopper has ordered from two Dosa Junction branches, Genie asks for the branch number.

The history query only identifies a candidate. The [chat handler](backend/src/modules/genie/genie.service.ts) uses the same authenticated MCP client for `view_cart` and `get_menu`. The current menu supplies eligibility, price and ETA. Genie checks the quantity against the remaining budget and applies the conversation limits. When an exclusion hides a dish, the saved line can explain what the previous order listed. It cannot establish what's on sale now. A blocked favourite leads to a question before another search.

In the [Delhi check](docs/evaluations.md#g2-my-usual), two orders led to a ₹231 Kung Pao Chicken suggestion. Saving a peanut exclusion blocked the same request. Selecting a card [checks the menu again](backend/src/modules/genie/follow-up.ts) and leads to the [usual checkout approvals](#what-counts-as-approval). The direct request uses no model calls. The recent exchanges sent to Gemini skip this lookup and its reply.

The trade-off is one aggregate query per request and a simple assumption that a repeat indicates a preference. A dish bought twice for someone else can win. Showing the count and waiting for selection gives the shopper a chance to correct that guess.

“My usual but cheaper” uses the current price of the favourite as a comparison. “Less spicy” uses the spice level. Genie checks up to three other base dishes from the same restaurant for the same quantity. “Same as yesterday” is a date lookup in Asia/Kolkata. One distinct personal dish is enough, even if it was ordered only once. Zero or multiple matches need clarification. Both lookups skip group and cancelled orders. The [tests](backend/src/modules/genie/usual.e2e-spec.ts) include yesterday’s Lemon Rice with a new peanut exclusion. Rebuilding a basket and interpreting “healthier” remain open.

### Hinglish

I kept checkout approval limited to **yes** and the existing buttons. “Haan, lekin do kar do” is a good reason for that choice. The shopper wants two portions and still needs to see the new total. [Checkout](backend/src/modules/genie/checkout.ts) sees the original message and checks the current reply ID. “Haan” alone retires the preview. “Nahi, rehne do” declines it and leaves the cart alone. The [second approval above ₹2,000](#what-counts-as-approval) still applies.

The [Hinglish parser](backend/src/modules/genie/hinglish.ts) reads one turn at a time. It matches whole actions because “do” can mean two, be part of “kar do” or start an English question. “Dusra wala” uses the displayed order. “Do kar do” sets the quantity to two. With two cart lines, [the same follow-up handler](backend/src/modules/genie/follow-up.ts) asks which line to change. The next reply can be in either language.

For searches, “₹300 tak” and “₹300 ke andar” include ₹300. “₹300 se kam” stops at ₹299. “Peanuts nahi chahiye” adds a conversation exclusion. The [limit check](backend/src/modules/genie/request.ts) takes the tighter cap and combines exclusions with the ones already in the thread. The saved profile still applies. In the [Bengaluru walkthrough](docs/guide.md#try-hinglish), three portions at ₹286 would fit the saved ₹1,000 budget. They exceed the ₹600 from chat. Genie explains the ₹858 total from the current cart and leaves two portions in place. The cart transaction and preview still enforce the limits.

That journey takes zero Gemini calls. For a less familiar Hinglish search, the [chat handler](backend/src/modules/genie/genie.service.ts) sends the original wording to Gemini with only `search_restaurants` and `get_menu`. The server filters the results and builds the cards from MCP data. In the [live Gemini check](docs/evaluations.md#live-gemini-with-the-local-app), “Add kuch teekha yaar” took two model calls and one search. It returned three spicy dishes within the previous turn's ₹350 cap and peanut exclusion. The cart stayed empty until a separate selection could be made.

The first pass assumes Hindi written in Latin letters. The common turns are cheap and easy to test. Spelling variations and unfamiliar ways of saying what to leave out need more testing. The [HTTP tests](docs/evaluations.md#b1-hinglish) use a model double to check how Genie handles false claims and unexpected tool calls.

### Time of day

“A vegetarian dinner without dairy under 350” already kept the diet, exclusion and price. The [request parser](backend/src/modules/genie/request.ts) lost “dinner” when it turned the rest into a meal search. I chose to keep that preference for ranking. If the shopper asks for dinner at 8 AM, dinner wins. If they ask for biryani, the dish search takes priority.

All six delivery cities use Indian Standard Time. The [meal clock](backend/src/modules/genie/meal-time.ts) reads the hour in `Asia/Kolkata`, independent of the server setting. The v1 menu has no meal tags. These windows and dish groups are assumptions for the first version.

| Local time    | First choices when available                       |
| ------------- | -------------------------------------------------- |
| 5 AM to 11 AM | Breakfast, including idli, dosa and upma           |
| 11 AM to 4 PM | Lunch, including thali, biryani and fried rice     |
| 4 PM to 7 PM  | Snacks, including dabeli, pani puri and vada pav   |
| 7 PM to 11 PM | Dinner, including biryani, khichdi and dal makhani |
| 11 PM to 5 AM | Keep the existing order for a general meal request |

[Genie](backend/src/modules/genie/genie.service.ts) starts with the eligible results from `search_restaurants`. It puts preferred dishes first and preserves the order within both groups. The usual distinct-name check still applies. If no preferred dish qualifies, Genie keeps the original order. The clock never opens or closes a restaurant. The catalogue still checks `is_open` and the same safety rules apply at selection and checkout.

The period stays with the search for “more”. A new search reads the clock again. A card number always refers to the displayed list. In the [browser check](docs/evaluations.md#b2-time-of-day), the second breakfast card still previewed the same ₹341 Rava Upma after an evening reload.

“Suggest a meal” needs one MCP search and zero model calls. For less familiar suggestions, Gemini gets the local meal period in its existing prompt during the four daytime and evening windows. It can use that hint alongside the shopper's wording. The trade-off is that direct ranking only sees the dishes MCP returned. A good breakfast option further down a restaurant's menu can be missing from that list.

### Voice in and out

I chose the browser's speech APIs for the first version. A shopper can correct a dish name, quantity or exclusion before it reaches chat. I kept the same text conversation and the same checkout approvals. Gemini still handles unfamiliar wording after Send. There is no separate Gemini Live session, audio endpoint or recording table.

The [voice hook](frontend/src/features/chat/useVoice.ts) requests Indian English and checks input and playback support independently. [Speech recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) depends on the browser and can use a remote service. Only the final result goes into the [draft](frontend/src/features/welcome/RequestDraft.tsx). It appends to existing text. Cancelling, typing or leaving the conversation invalidates the microphone session. A late result cannot overwrite newer typing.

The detail that mattered for checkout was the [reply ID](frontend/src/features/chat/useChat.ts). Sending a standalone yes normally attaches the current preview ID. A spoken “Yes.” would match that rule too. The draft remembers that it came from speech, even after a punctuation edit. Both Send and Enter stop before posting that approval. Clearing the draft allows a fresh typed yes. The existing buttons still work, including the second approval above ₹2,000. This check belongs to the web input. The server still verifies the session, current preview, expiry and reply ID. A plain text API request carries no proof of how the client entered it.

[Listen](frontend/src/features/chat/ChatPanel.tsx) uses [speech synthesis](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis) on a completed reply. The card readout uses the displayed order, quantities, totals, delivery estimates and listed allergens. It skips partial streams, tool activity and expired previews. Starting dictation stops playback so the mic doesn't pick up Genie's reply.

The browser controls passed the [local journey](docs/evaluations.md#b3-voice-in-and-out). The remaining risk is recognition quality for dish names, prices and Hinglish on a real phone. That is the next comparison to make before taking on a separate voice provider.

### Weather

I wanted to answer a small question. If the same shopper asks for dinner in Mumbai on a rainy evening, which eligible dish should come first? In the [fixed-clock check](docs/evaluations.md#b4-weather), Veg Dum Biryani led at 8 PM without a weather report. With rain, Millet Khichdi moved ahead of it. Asking for biryani still found biryani.

I kept the existing MCP search and used weather to break ties within the [meal period](backend/src/modules/genie/meal-time.ts). The catalogue and chat limits decide what qualifies. Drizzle, rain or showers favour dishes such as Vada Pav and Millet Khichdi. Otherwise Genie favours salads and Lemon Rice at 32°C or above, and Rava Upma and Dal Makhani at 18°C or below. These are assumptions about dish names. The menu doesn't say how a dish is served or what a shopper likes in the rain.

The [weather service](backend/src/modules/genie/weather.ts) sends the [city centre](backend/src/modules/identity/profile.ts) to the [Open-Meteo forecast API](https://open-meteo.com/en/docs). The address, personal coordinates and chat stay out of the request. The service checks the timestamp, units, temperature and weather code. Concurrent requests for the same city share one lookup. Each Nest process caches a successful result for 15 minutes, including ordinary weather. After a failed lookup it keeps the meal-time ranking and waits a minute before trying again for that city.

Millet Khichdi came first in Chennai on Render. It was also first without rain in the [local replay](docs/evaluations.md#weather-lookup-diagnostics). I raised the timeout from one second to 2.5 seconds and kept the fallback. A slow lookup can now add up to 1.5 seconds of extra wait. The server logs one result per lookup so I can distinguish ordinary conditions from a failed request. Cache hits produce no extra logs. The [log fields](docs/staging.md#25-b4-weather) stay out of the chat and MCP responses.

[Genie](backend/src/modules/genie/genie.service.ts) saves the city and weather hint with the original period for “more”. It never refreshes the weather to resolve a card number. Explicit meal periods, named dish searches, “my usual”, the late-night fallback and checkout skip the lookup. The [chat](frontend/src/features/chat/ChatPanel.tsx) credits Open-Meteo on affected replies, including after reload.

“Suggest something for this weather” uses zero Gemini calls. For unfamiliar wording, Gemini can get a short hint on the existing turn that picks dish IDs after a broad, read-only MCP search. Only a fixed description such as “Cool weather in Delhi” reaches the prompt. The server still resolves IDs against eligible results. Weather adds no MCP tool, model round or approval path.

### Shared orders

I kept checkout with the person who started the order. The case I wanted to catch was a friend changing the quantity while the owner was looking at the total. In the [two-session check](docs/evaluations.md#b5-shared-orders), a second Idli Sambar changed ₹629 to ₹915. The owner had to review the new total. The server rejects the old approval even during the five seconds before the next screen refresh.

**Joining.** The [web app](frontend/src/main.tsx) reads a random invitation from the URL fragment and removes it from the address bar. It keeps the invitation in the tab through sign-in and onboarding. The [group service](backend/src/modules/ordering/shared-orders.service.ts) stores a hash and checks the 30-minute expiry, delivery city and restaurant when a shopper joins. Anyone with a valid link and a signed-in profile in the same city can join. Expiry stops new joins. Existing members can finish their order.

**Whose dish is it?** The personal cart combines quantities by profile and dish. [Migration 0004](database/migrations/0004_shared_orders.sql) gives the shared cart its own membership and keys each line by group, profile and dish. Two friends can both add Idli Sambar and remove their portions independently. The [controller](backend/src/modules/ordering/shared-orders.controller.ts) gets the profile from the web session. The request cannot choose another contributor or supply a price.

The menu uses the existing [catalogue rules](backend/src/modules/catalogue/policy.ts). Diet, exclusions and the subtotal limit apply to the person who added the dish. Friends may have different diets. The group total must fit both the selected cap and the owner's current budget. One restaurant prepares the order and the owner's address determines travel time. The group view shares names and items and leaves out personal profiles and delivery addresses.

**Approval.** Writers lock the same group row in PostgreSQL. A new member or item edit advances the revision and clears the preview in that transaction. Changing a contributor's saved profile also clears the affected approval. The owner previews a specific revision. [Checkout](backend/src/modules/ordering/orders.service.ts) rechecks the cart, owner, session, group and five-minute confirmation before placement. Above ₹2,000 the first yes rotates the reply ID. A retry with the old ID cannot count as the second yes. A unique group reference on the order prevents duplicate placements.

I kept one outstanding preview per owner. Reviewing another cart can supersede the first preview. Group checkout leaves personal cart items alone. [My usual](backend/src/modules/genie/usual.ts) skips shared orders because a friend's choices would otherwise count towards the owner's preferences.

The [group screen](frontend/src/features/group/GroupCart.tsx) polls while the order is open and reuses the [approval buttons](frontend/src/features/cart/Approval.tsx). No speech control or Gemini call is involved in group checkout. The web endpoints leave the ten MCP tools unchanged. The trade-off is that this first version remembers the last group in the current tab. There is no account-wide list of groups or way to revoke a forwarded link early.
