# Staging on Neon and Render

Run staging commands from the repository root. This procedure uses the developer's machine to apply reviewed SQL to Neon. GitHub Actions tests the same migration files in disposable PostgreSQL. Render runs the app. A Git push alone leaves Neon unchanged.

Before the first deploy, commit the workspace files, migrations including `meta/`, seed JSON, tests and workflow. Push to `main` and wait for CI to pass. Confirm `git status --short` is empty and record `git rev-parse HEAD`. Use that revision for setup and the initial Render build.

## 1. Create the staging database

1. Open the [Neon Console](https://console.neon.tech/), choose your organization and create a project named `twiggy-genie-staging`.
2. Choose AWS Singapore (`ap-southeast-1`) if the app will also run in Singapore. Expand Postgres settings and select PostgreSQL 17 to match Docker. Leave optional services off. The app already uses Better Auth.
3. Create the project and open **Connect**. For this dedicated staging project the default branch and database are sufficient. Record their names. Choose the database owner role for migrations.
4. Switch **Connection pooling** off. Copy the direct connection URL into the local file below. The host is the portion between `@` and the next `/`, excluding any port.
5. Select the same branch and database and switch pooling on. Use this pooled URL for the Render runtime. The endpoint ID now ends in `-pooler`. See [Neon connection pooling](https://neon.com/docs/connect/connection-pooling).

The local settings file may already exist. On a fresh checkout, create it once in PowerShell.

```powershell
if (-not (Test-Path .env.staging)) { Copy-Item .env.staging.example .env.staging }
```

Fill in the two values locally. Keep the ordinary `.env` pointed at Docker.

| Setting                | Value                                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `STAGING_HOST`         | The staging endpoint hostname from Neon, without the scheme, port or path. It starts with `ep-` and ends in `.neon.tech`.                                                |
| `STAGING_DATABASE_URL` | Full direct connection string for the same host, including the database name and `sslmode=require` or `sslmode=verify-full`. Keep `channel_binding=require` if provided. |

The script reads only `.env.staging` for the connection. It rejects a missing or mismatched host and pooled URLs. Check the selected branch yourself. The script cannot infer a branch's purpose from its hostname. Never commit or paste a connection string into a CI log.

## 2. Initialize once

```powershell
pnpm install --frozen-lockfile
pnpm staging:setup
```

Setup applies pending migrations, seeds only if both catalogue tables are empty, then compares all restaurant and dish fields with the v1 files. Expect 120 restaurants and 3,000 dishes. The 40 intents remain evaluation fixtures. A partial catalogue fails verification without overwriting existing records. Inspect differences before repairing it.

For later releases, review new SQL and apply backward-compatible migrations before switching the app. Keep the old schema usable until the previous app revision is retired.

```powershell
pnpm staging:migrate
pnpm staging:verify
```

Verification only reads the catalogue. Run unit and E2E tests locally or in CI. Avoid putting a staging URL in the shell's `DATABASE_URL` because it overrides the Docker settings for regular commands.

## 3. Deploy the application manually

1. Open the [Render Dashboard](https://dashboard.render.com/) and select **New → Web Service**. Connect GitHub and select `Hellkryptonium/twiggy-genie`.
2. Use the name `twiggy-genie-staging` if available. Select Node, Singapore and branch `main`. Leave **Root Directory** blank so the build sees the frontend, backend and database packages.
3. Choose the instance plan. For evaluation, prefer an instance that stays awake. Under **Advanced** or **Settings**, set **Auto-Deploy** to **Off** for the manual migration process.
4. Generate a fresh secret locally. Store it in the Render environment settings. Keep it stable across releases.

```powershell
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

5. Enter these commands and environment variables. Check the public hostname assigned by Render. If the final URL differs, update `BETTER_AUTH_URL` and redeploy before testing authentication.

| Setting              | Value                                                                             |
| -------------------- | --------------------------------------------------------------------------------- |
| Build                | `pnpm install --frozen-lockfile --prod=false && pnpm build`                       |
| Start                | `node backend/dist/main.js`                                                       |
| Health path          | `/api/health`                                                                     |
| `NODE_VERSION`       | `24.19.0`, matching `.node-version`                                               |
| `NODE_ENV`           | `production`                                                                      |
| `DATABASE_URL`       | Neon **pooled** URL for the same branch and database. Turn pooling on in Connect. |
| `BETTER_AUTH_URL`    | Public HTTPS origin of the Render service, without a path                         |
| `BETTER_AUTH_SECRET` | A new secret unique to staging. Use the generation command in the README.         |

6. Create the web service. Render starts the first build. Compare the revision in the deploy log with the SHA you recorded. Let Render supply the port. Keep migration and seeding commands out of the application start command.

## 4. Verify before marking F09 complete

1. Confirm `GET /api/health` returns 200. This only tests liveness.
2. Use the [README example](guide.md#try-discovery) with the public HTTPS origin. Obtain a new token through `POST /api/eval/token`. Local tokens belong to a different database.
3. Connect Inspector to `/mcp` with the staging bearer header. List tools, run `search_restaurants` and request `get_menu` for `R001`.
4. Confirm a request without a token returns 401. Check `R007` for omitted descriptions and `R013` for closed-restaurant rejection using a Bengaluru profile.
5. Record the tested revision and results in the build order. Keep credentials out of screenshots and logs.

## 5. Release a schema change

Phase 3 already includes [0002_ordering.sql](../database/migrations/0002_ordering.sql). It adds cart items, confirmations and orders. No new environment variables or reseed are needed. For future schema changes, edit `database/src/schema.ts` and generate a migration locally.

```powershell
pnpm db:generate --name=describe_the_change
git status --short
```

Review the new SQL and metadata under `database/migrations/`. Keep applied migrations intact. If a column needs replacing, add its replacement first, deploy compatible code, backfill data and remove the old column in a later release.

```powershell
pnpm db:migrate
pnpm build
pnpm test
pnpm test:e2e
```

1. Commit the schema, generated SQL, metadata, implementation and relevant tests together. Push and wait for the exact revision to pass CI.
2. Check the working tree is clean. Copy the SHA from `git rev-parse HEAD`. From this checkout, run `pnpm staging:migrate`. Drizzle reads the [migration journal](https://orm.drizzle.team/docs/drizzle-kit-migrate) and applies pending migrations. A failed migration stops the release.
3. Run `pnpm staging:verify` to check catalogue fidelity. This checks the original restaurant and dish data only. Verify the new feature separately.
4. In Render, use **Manual Deploy → Deploy a specific commit** and select the same SHA. Repeat the public checks above and exercise the changed feature.

For a code-only release, skip migration generation and database changes. Deploy the tested commit directly. If a deployment fails after a migration, the previous app must still be able to use the updated schema. Redeploying code does not revert SQL.

### When to automate

Keep one migration runner per release. A manual [GitHub Actions workflow](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) becomes useful when a second maintainer needs to release. Restrict it to the protected staging environment and tested main revision, serialize runs, and provide staging credentials only to the migration step. The current script reads a local file, so a runner would need to create that file from secrets or explicitly support environment inputs.

For a paid Render web service, a [pre-deploy command](https://render.com/docs/deploys#pre-deploy-command) can run migrations after the build and before the new version starts. That option also needs the direct staging credentials. Never run the initial seed on each deployment.

## 6. Verify ordering

After CI passes for the Phase 3 commit, run `pnpm staging:migrate` and `pnpm staging:verify` from that checkout. Deploy the same SHA on Render. Once the service is ready, run this from the repository root.

```powershell
pnpm mcp:verify https://twiggy-genie-0e0k.onrender.com
```

This uses the public evaluation endpoint and an official MCP client. It creates one synthetic profile and checks all eight required tools plus cart editing. It exercises rejected additions and confirmations, places a simulated order, tests replay protection, then tracks and cancels the order. It leaves the profile and order in staging. A failed run can stop before cancellation. Use only with a simulated Twiggy service. The check needs no Neon credentials.

The SDK also checks every published input and output schema for array-valued `type` fields. To check the deployed schemas in Inspector, reconnect to the public `/mcp` endpoint with a staging token and follow the [Inspector steps](../README.md#checks).

For a manual test, create a Pune vegetarian profile with a ₹3,000 budget and no allergens. Add 21 units of D0558. The ₹2,100 preview requires a second approval. Confirm that the first placement returns `SECOND_CONFIRMATION_REQUIRED` and no order ID. Ask again before sending the same ID with `confirm_high_value` set to true. Check the resulting status and cancel within 45 seconds.

## 7. Phase 4 preparation

F17.1 adds [migration 0003](../database/migrations/0003_genie_history.sql) for chat history and approval bindings. Before the manual Render deploy, follow section 5 and run `pnpm staging:migrate` then `pnpm staging:verify` from the tested checkout. No reseed is needed. Deploy the same revision. Keep one instance while the guard against simultaneous turns runs inside NestJS.

The [Gemini smoke test](guide.md#check-genie-locally) and [evaluation runner](evaluations.md) run locally. Render can still serve REST and MCP without a Gemini key. For live chat, set `GEMINI_API_KEY` in Render's server environment and optionally set `GEMINI_MODEL`. Keep the key out of `.env.staging`, frontend builds and CI.

After a manual release, repeat the public SDK check above. Use the [chat example](guide.md#try-genie-chat) with the Render origin and a fresh staging web session. Confirm a search, a cart edit, a preview and a separate yes. Record the SHA and result. Each model call consumes quota. Review usage limits before opening public access.

Before approving, [read the history](guide.md#resume-a-conversation) from the same session. Verify the current total and pending reply ID against the latest preview. A separate login for the same account should return the transcript with `pending: null`. A cart edit should invalidate the old reply ID. Use synthetic messages because transcripts persist in PostgreSQL. Keep automated evaluation traffic on Docker.

F16.3 needs no additional migration or environment variable. On a fresh Mumbai nonvegetarian profile with an empty cart and a ₹1,000 budget, try [the quantity and alternatives walkthrough](guide.md#check-quantity-and-alternatives). Verify the two-portion preview, the read-only search and that accepting other suggestions leaves the cart unchanged. Run `pnpm gemini:verify` locally before a paid evaluation. An HTTP 402 indicates a Gemini billing problem. A working quantity preview alone does not verify model access.

F16.4 uses the same migration and environment. After a manual deploy, run the [Delhi example](guide.md#check-an-unavailable-order) against the Render origin. Check the empty cart after “yes” and the two-portion preview after selection. Use a separate free-form search to verify Gemini because this recovery path uses only MCP.

F16.5 needs no additional migration, configuration or seed change. After a manual deploy, use [Check direct searches](guide.md#check-direct-searches) with a fresh staging account. Verify the MCP trace and empty usage list for both searches. Check Gemini separately with “Find a crispy dosa” and inspect the returned usage.

F16.6 needs no new environment variable or migration. The shared pause lives in memory on the current Render instance. If a provider limit occurs, check the [chat error code and wait time](guide.md#when-gemini-is-slow-or-busy), then try “Find a dosa” during the pause. Check the cart before requesting a fresh preview. Use the [local failure tests](evaluations.md#f166-provider-failures) to simulate errors without exhausting staging quota.

F16.7 is a [local comparison](evaluations.md#f167-flash-lite-comparison). It needs no migration or new variable. A manual model change on Render uses the existing `GEMINI_MODEL` setting. After a change, check `usage.model` on a free-form request and verify a separate preview and approval. Keep the previous model ID available for rollback.

F16.7.1 selects `gemini-3.5-flash-lite` by default. During the manual Render release, change an existing `GEMINI_MODEL=gemini-3.1-flash-lite` override to `gemini-3.5-flash-lite` or remove the override to inherit the default. No migration or reseed is required. After deployment, verify the model on a free-form search. Then repeat [the allergy check](guide.md#check-an-allergy-conflict) on a fresh session. The refusal should use zero model calls. The local switch leaves Render untouched.

F16.8 uses the tracked `twiggy_genie_v1/dishes.json` at startup for explanations. Keep the repository root and v1 seed in the deployment. No new variable or migration is needed. After the manual release, use a fresh Bengaluru profile excluding peanut and ask “Could I get some lemon rice for lunch?” Expect an explanation naming peanut and no cart change. Keep the [full rehearsal](evaluations.md#f168-live-rehearsal) on Docker.

### F18.1 web preview

The existing Render commands build `frontend/dist` and start NestJS. Keep the same service, public `BETTER_AUTH_URL` and `/api/health` check. F18.1 adds no migration or frontend environment variable. Never expose server secrets through `VITE_*`.

After a manual deployment, check the illustration and **Connected** status. Refresh a missing page and use its link home. Confirm that `/api/health` still serves JSON, `/api/missing` returns 404 and an unauthenticated `/mcp` request returns 401. A green health check alone cannot show whether the frontend build was included.

### F18.2 and F18.3 browser accounts and onboarding

Keep the existing server-side `BETTER_AUTH_SECRET` and set `BETTER_AUTH_URL` to the exact public HTTPS origin. Neither change needs a new environment variable, migration or seed step. Deploy the web app and API together so the first-save guard is active.

1. After a manual release, open `/` in incognito. Expect `/login`. Open `/signup` directly and refresh it to check the production page fallback.
2. Create a test account with unique credentials. Reload `/onboarding`. The session should survive. A profile 404 is expected until setup.
3. Follow the [Bengaluru example](guide.md#try-the-web-preview) with a synthetic address. Saving writes a profile to staging. Confirm the city appears and the restaurant results respect the saved limits. Reopening `/onboarding` should return to the home page.
4. Enter a draft, sign out and reload. Verify that the sign-in form returns. Try a wrong password, then the correct one. The old draft should be gone and the saved profile should remain.
5. If sign-in fails, check the origin and HTTP status. Keep cookies, secrets, addresses and response bodies out of screenshots and logs.

### F18.4 preference edits

Deploy the frontend and API together. This change needs no new environment variables or migration. The editor uses the `ETag` returned by `GET /api/profile` and sends it back in `If-Match`.

1. Choose **Edit** beside **Food profile** in two tabs on the same test account. Confirm the saved city, address, diet, allergens and budget. Change the budget in the first tab, cancel and reopen. The original amount should remain.
2. Save a different budget in the first tab. Try saving the older form in the second. Expect HTTP 412 and a message to refresh. Reload and check the newer budget.
3. Sign out and use another test account. Check that the previous address and exclusions are gone. An account without a profile should go to setup even on a direct visit to `/preferences`.
4. Before release, run the [local profile and checkout tests](guide.md#try-the-web-preview) against Docker. They cover the pending Genie approval and the REST confirmation. Check [browser ordering](#11-verify-browser-ordering) separately.

### F18.5 signed-in layout

Deploy the UI and API together for the cart account check. No migration, seed or environment change is needed for this step.

1. Sign in with a test account. Check the city, diet, budget and exclusions against the saved profile. The home page should omit the street address.
2. On desktop, check the cart beside the draft. On a phone, expand **Your cart** above the draft and find **Food profile** below it. Type a draft and choose **Refresh cart**. The text should remain.
3. Compare the cart with `/api/cart` in the same browser. On a fresh account expect an empty cart. With an existing cart, check the line totals and restrictions. The [populated cart walkthrough](guide.md#check-the-signed-in-cart) uses local Docker.
4. Sign out and use a second test account. Confirm that the previous cart, preferences and draft are gone. Keep session cookies and profile IDs out of shared logs.

### F18.6 account journey

Run [`pnpm account:verify`](guide.md#verify-the-account-journey) locally before release. The check uses Docker and a temporary local server. It does not verify Render or a physical phone. Deploy the API and web build together. F18.6 adds no database migration or staging configuration.

1. On desktop and a phone, start with fresh private sessions. Visit `/Preferences/` while signed out and expect `/login`. Use separate test accounts with synthetic addresses.
2. Sign up, reload during onboarding, save a profile and verify it after refresh. Cancel an address change, reopen the editor and confirm the original value. Save a new budget and check the home page.
3. Type a draft, refresh the cart and verify the draft survives. Sign out, reload and use Back. Private pages should stay inaccessible. Sign in again and verify the saved preferences and a blank draft.
4. For the account-switch case, leave setup unfinished in one tab. Sign out in a second tab and sign up as a different shopper. The first tab should reset on refocus. If the stale form submits before the refresh, expect HTTP 409. The new shopper must still have an empty setup form.
5. Check the deployment logs for Better Auth’s shared rate-limit warning. Verify how the hosting proxy identifies clients before changing trusted proxy settings.

## 8. Hosted verification

On 24 December 2026 UTC, Render marked [`10575e3`](https://github.com/Hellkryptonium/twiggy-genie/commit/10575e3763ed5599d49d0b7548051f7d9fb097b8) **Live** after the manual deployment. The full revision matched GitHub `main` and the local checkout. The JavaScript, CSS and cloche SVG linked from the [home page](https://twiggy-genie-0e0k.onrender.com/) matched the SHA-256 hashes of a fresh local build.

| Check                                                  | Observed on staging                                                                                                                                                                                                                     |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Neon                                                   | Read-only queries confirmed the `0003` migration record, `genie_turns`, its profile index, both approval columns and validated foreign keys. All 120 restaurants and 3,000 dishes matched v1 field by field.                            |
| Routing and access                                     | Health returned 200 and `/preferences` served HTML. A missing API route returned 404. Signed-out requests to profile, history and MCP returned 401.                                                                                     |
| [MCP SDK](#6-verify-ordering)                          | All ten tools and their schemas passed. Invalid additions and stale or reused confirmations were rejected. The client placed, tracked and cancelled a simulated ₹343 order.                                                             |
| [Genie API](evaluations.md#hosted-smoke-check)         | The direct search and allergy check used zero model calls. A free-form search reached Gemini 3.5 Flash Lite. In Delhi, accepting alternatives left the cart empty. Selecting the first option produced a ₹184 preview for two portions. |
| [History and checkout](guide.md#resume-a-conversation) | A second login saw the same history with no pending approval. An address edit kept the ₹343 cart and cleared the previous prompt. A fresh preview had a new reply ID.                                                                   |
| High-value checkout                                    | In Pune, 21 × D0558 cost ₹2,100. The first yes returned `SECOND_CONFIRMATION_REQUIRED` with a new reply ID and no order. Replaying the first yes returned `STALE`. The test declined the second prompt.                                 |
| [Account journey](#f186-account-journey)               | Desktop Chrome (1366 × 768) and touch emulation (390 × 844) passed signup, reload during setup, editing, sign-out, Back and return login. The ₹350 budget and ₹343 cart returned with a blank draft. No draft reached chat.             |
| Concurrent tabs                                        | An outdated preference edit returned 412. Submitting unfinished setup after switching accounts returned 409. The new shopper still had no profile and the address field was empty.                                                      |

The browser checks used fresh sessions and the same-session cart API to populate the read-only cart. Five synthetic web accounts, their test history, one evaluation identity and the cancelled order remain in staging. The local `pnpm account:verify` command targets Docker. Use the steps in section 7 to repeat the hosted journey.

On 25 December 2026 I manually deployed `3e526b5`. I had supplied the wrong Gemini key to Render; after correcting it, I confirmed live chat worked. My `pnpm mcp:verify https://twiggy-genie-0e0k.onrender.com` run reported that all eight required tools and both cart edits passed, and that the simulated order was cancelled. I consider the staging checkpoint through F21.2.1 complete. I did not record individual network or device outcomes.

Separate hosted checks on that revision matched the web assets and exercised all ten tools. A Pune request for ten portions on ₹400 returned a ₹40 unit cap and an empty cart. An old approval failed after an edit. A ₹2,000 preview took one approval while ₹2,100 and ₹3,430 each asked again. The order stream showed PLACED and ACCEPTED. The staging database retains synthetic test accounts, evaluation identities and simulated orders from these checks. The earlier generic 503 on a model-backed request did not explain the key problem in the browser. The next release adds a reference for cases like this.

The [Phase 4.1 verification](#20-phase-41-release) below supersedes that checkpoint for chat, browser ordering, MCP and live tracking.

### Open release checks

- Hosted sign-in and sign-out passed on one network. Better Auth isolation between different public addresses still needs [the two-network check](#9-verify-auth-rate-limits). The chat countdown tests a separate signed-in account limit.
- [GitHub Actions run 3](https://github.com/Hellkryptonium/twiggy-genie/actions/runs/51642414649) initially stopped before verification because of a billing restriction. GitHub later reported success for `10575e3`. [CI for `3e526b5`](https://github.com/Hellkryptonium/twiggy-genie/actions/runs/51676333253) also passed.
- Repeat the journey on a physical phone. The `10575e3` web preview kept messages as drafts. Chat and approval checks used the API.

## 9. Verify auth rate limits

The hosted version includes F18.7. It uses the existing migration and seed. Render sets `RENDER=true`. The [auth middleware](../backend/src/configure-app.ts) assumes the public service receives a single `CF-Connecting-IP` controlled by Cloudflare. The public response confirmed Cloudflare was in the path. Only a check after deployment can show whether the app gets a usable address.

1. Confirm the deployed revision in Render. Use two clients with different public addresses, for example a laptop on Wi-Fi and a phone on mobile data. Two tabs on one network can share a limit.
2. During a quiet period, open [sign-in](https://twiggy-genie-0e0k.onrender.com/login) on the phone and prepare a valid test login. Leave the form ready to submit. Wait at least ten seconds after any prior sign-in attempts.
3. Run this in PowerShell 7 on the laptop. The empty requests create no accounts. The first three should reach validation (400). The fourth should hit Better Auth's existing limit (429).

   ```powershell
   $url = 'https://twiggy-genie-0e0k.onrender.com/api/auth/sign-in/email'
   1..4 | ForEach-Object {
     (Invoke-WebRequest -Uri $url -Method Post -ContentType 'application/json' -Body '{}' -SkipHttpErrorCheck).StatusCode
   }
   ```

4. While the laptop is limited, submit the phone login. Expect success. After ten quiet seconds, repeat one empty request on the laptop and expect 400. Check the new deployment's logs for the shared-limit warning. Record the revision and outcomes without recording credentials or IPs.

If both clients are blocked or the warning returns, confirm the proxy path and whether the edge supplies and overwrites the client header. Keep the shared fallback enabled until the address source is verified. The [local regression](../backend/src/modules/identity/auth-rate-limit.e2e-spec.ts) simulates the header and cannot establish that deployment property.

## 10. Verify streaming chat

Deploy the API and web build together. F19.1 reuses migration `0003` and the existing server-side Gemini settings. No new variable, seed step or migration is required. Keep one instance for the per-profile turn guard.

1. Follow the [browser walkthrough](guide.md#try-streaming-chat) with synthetic data. Check desktop and phone layouts. Verify a direct dosa search, a numbered selection, the current total and a decline. Refresh and check that the activity remains visible.
2. In the browser Network panel, check that the authenticated chat POST returns `application/x-ndjson`. Use **Find a crispy dosa** for a model-backed search. Look for activity before the final reply. Fast calls can arrive together. If the whole turn consistently appears at once, compare with the [local streaming test](../backend/src/modules/genie/stream.e2e-spec.ts) and check for proxy buffering.
3. Check that [regular API chat](guide.md#try-genie-chat) still returns JSON. Reload a checkout preview in the browser and check that it asks for a fresh checkout. Never share request headers or live reply IDs in the walkthrough.

## 11. Verify browser ordering

F19.2 changes the final stream event and its browser reader. Deploy the web build and API together. Keep migration `0003`, the existing catalogue and the same environment settings.

1. On desktop and mobile, repeat [the Delhi example](guide.md#try-browser-ordering). Check that choosing alternatives leaves the cart empty. Compare the ID of the second suggestion with the cart item after sending **2**. A different search can return a different ranking.
2. Change a quantity, remove a line and confirm the server totals and ETA. Declining keeps the cart. Reload a preview and check that **Review order** is available and the previous approval is gone.
3. On a Pune vegetarian test profile with ₹3,000 and no exclusions, add 20 units of D0558 to an empty cart using the same session's cart API. Increase to 21 and check that **Continue** produces a second ₹2,100 prompt without placing an order. Choose **Decline**. Decrease to 20 and check the single ₹2,000 approval.
4. Record the deployed revision, device and results. These checks use simulated orders and synthetic profiles. Ordering actions and typed messages share a limit of 20 chat requests per minute per signed-in account.

## 12. Verify live tracking

Deploy the web build and Nest API together. F20 reuses migration `0003`, the existing origin and the same Neon connection. No new environment settings are required.

1. In a fresh browser session, follow [Try live tracking](guide.md#try-live-tracking) with synthetic details. Check that the placement reply includes a card. In Network, look for one `GET /api/orders/:order_id/events` for that order with `text/event-stream`. The initial status should arrive before delivery.
2. Leave the tab open through acceptance, then disconnect the network until preparation starts. Reconnect and verify that the card catches up. Reload once. Check the original order reference and make sure no second approval or placement occurred.
3. Watch for **Out for delivery** and **Delivered**. The stream should close on delivery. If all the changes arrive together, compare the hosted event timing with [the local run](evaluations.md#f20-live-tracking) and check proxy buffering.
4. On a second simulated order, cancel before preparation using the same shopper's [ordering API](guide.md#try-an-order). Verify the card shows **Order cancelled** after the next check and stays cancelled across reload.
5. Repeat on a phone. Record the revision, device and observed stages. Keep session headers and real account details private.

## 13. Check development diagnostics stay local

F21.1 needs no new variable or migration. Run the [conversation baseline](evaluations.md#f211-conversational-baseline) against local Docker only. On the deployed web app, send **Find a dosa** and check that the MCP activity remains visible without a model call counter. The chat POST should omit `X-Genie-Debug` and its final stream event should contain no `diagnostics`. The existing JSON evaluation API retains its usage fields.

## 14. Verify conversational replies

F21.2 uses the existing Gemini settings and migration `0003`. After the manual release, use a fresh synthetic profile for [the conversation walkthrough](guide.md#try-a-conversation).

1. Ask **Who are you?** and **What can you help me with?**. Check that Genie answers directly, uses the correct city and opens no checkout prompt.
2. Ask for **something nice** and answer **a meal, please**. Check for a single question followed by a real menu search. The cart should stay empty.
3. Compare the three Kung Pao Chicken cards with **help me choose**. Send **second one** and compare the preview with the original card. Ask **Help** instead of approving. Confirm that the previous approval disappears and the cart remains intact.
4. In a new chat, try a paraphrase such as **What's your role in this app?**. This can consume Gemini quota. Check for a helpful reply without a price, allergy or placement claim invented by the model. Record the wording and outcome separately from the local evaluation.

## 15. Verify budget warnings and approvals

After manual deployment, refresh the MCP tool list. This change needs no migration or new environment variable.

1. Issue a token with `{"city":"Pune","diet":"veg","allergens":[],"budget":400}`. Call `search_restaurants` with `{"query":"paneer biryani","quantity":10}`. Expect empty results and `budget_warning.max_unit_price` of 40. Check that `view_cart` is empty and `preview_order` fails.
2. In Genie try **order 10 paneer biryanis for the office** with the same preferences. Look for one question about quantity and no approval buttons.
3. With a fresh vegetarian Hyderabad profile, no allergens and a ₹5,000 budget, repeat the request. Verify the dish, count and total above ₹2,000. Approve once. Expect a fresh approval prompt and no order ID. Decline the second prompt.

## 16. Verify Gemini traffic protection

F21.2.2 is a code-only change. The application defaults to `GEMINI_REQUESTS_PER_MINUTE=12` for the confirmed 15 RPM free-plan quota. Each process independently allows two active provider requests and up to eight queued requests for up to 65 seconds. Requests wake automatically as starts leave the rolling window. A 250 ms margin accounts for the gap between admitting an attempt and starting the SDK call. No migration or seed change is needed.

Keep one Render instance while using this per-process guard. Local evaluation and Render traffic share the provider project but not the in-memory counter, so do not run them at the same time. The burst, queue-expiry and cancellation behavior is covered with mocked provider calls; do not spend free-plan quota trying to reproduce a burst against Gemini. After deployment, use one ordinary model-backed chat request and confirm it completes. Direct searches and checkout should remain available during a Gemini pause.

## 17. Verify cart context

F21.3 is a code-only change. It needs no migration or environment variable.

1. Use the Delhi ₹300 conversation scenario. Search for **Kung Pao Chicken**. Find the ₹277 Kung Pao Chicken (Large) from Royal Point 3, using **Show more** if needed. Choose **Add**, then click **Decline** on the preview. This sends “no” with the active reply ID. Expect a `CLARIFY` reply that states the cart is ₹277, leaves ₹23 under the ₹300 limit and offers one eligible replacement from the selected restaurant.
2. Use **Replace item** on the offered card. Expect a fresh `PREVIEW` and the dish, quantity and restaurant shown by the card. Confirm the original ₹277 cart remains unchanged before this explicit selection.
3. Try an addition or model-directed swap that would make the cart exceed the effective budget. Expect a clarification and no cart mutation. For a cart with multiple lines, respond with the dish name to complete an intended edit; do not accept a silent replacement.
4. Ask for a dish from another restaurant or ask to remove an item. The server should clarify or keep the existing cart. A restaurant or item must not change from a model suggestion alone.

## 18. Pre-F21.4 combination checkpoint

The local pre-F21.4 check needs no hosted deployment or live Gemini call.

1. Run `pnpm dev` and create a disposable non-vegetarian Bengaluru ₹300 account. Confirm search results are verified cards and a ₹286 preview creates an actual cart line.
2. Decline the preview and select the first same-restaurant replacement. Confirm the replacement becomes a ₹228 preview and the original restaurant remains unchanged.
3. Try an addition that would exceed the cart limit and try an item from another restaurant. Expect clarification and no mutation.
4. Create a ₹286 preview, lower the saved budget to ₹200, save and reload. Expect the cart to show the over-budget amount and the old approval to require a fresh preview. A standalone yes should not place the order.
5. Run the targeted stale, follow-up, history, selection and edge suites plus the full local unit, HTTP/MCP, formatting, lint, typecheck and build gates.

## 19. Verify F21.4 recommendation variety

1. Search for a broad meal or cuisine. Expect distinct base dishes rather than multiple variants of the same dish. A named dish search should retain variants as separate cards.
2. Send **more** after a list. Expect fresh cards within the original scope when distinct choices remain. If the result is empty, compare distinct base names with the [Delhi finding](evaluations.md#phase-41-on-render).
3. Compare a displayed list. Each explanation should use the verified price, ETA or rating instead of an invented value.
4. Ask for a recommendation while the cart contains ₹277 under ₹300. Expect ₹23 remaining, same-restaurant replacement guidance and no cart mutation. Run the 12-turn conversation replay locally if Gemini access is enabled. No deployment or live provider call is part of this checkpoint.

## 20. Phase 4.1 release

I pushed the reviewed changes and deployed manually on 25 December 2026. [GitHub Actions run 5](https://github.com/Hellkryptonium/twiggy-genie/actions/runs/51825143244) passed for `abca733`. The public health endpoint returned `{"status":"ok"}`. The JavaScript, CSS and cloche SVG matched that revision's local production build byte for byte. The public endpoint does not expose the backend commit SHA. This check used the served files and the new API behavior. No migration, reseed or required environment change followed `3e526b5`.

### Hosted results

- Anonymous access to profile, history, chat and MCP returned 401. The official MCP client exercised all eight required tools and both cart edits. [Live model and ordering results](evaluations.md#phase-41-on-render) cover a separate Gemini request, the chat limit, the Delhi swap and the ₹2,000 boundary.
- A hosted adaptation of the [account journey](../backend/scripts/verify-account.mjs) passed in desktop Chrome at 1366 × 768 and touch emulation at 390 × 844. It covered sign-up, onboarding, preference edits, sign-out, sign-in, restored cart and history, dish cards, decline, invalidated approval after reload and fresh checkout. Both runs checked for horizontal overflow and uncaught page errors.
- Desktop tracking recovered the placed order after a reload, showed acceptance and preparation, recovered again during preparation, then reached out for delivery and delivered. The mobile run recovered live tracking after a reload and received the cancellation update. Each journey recorded one placement.
- The tests used synthetic data. Test identities, histories, carts and simulated order records remain in staging. The local account verifier still targets Docker. Physical phone use, two independent networks, a forced network outage and production log inspection were outside this check.

### Repeat the release checks

1. Push the reviewed changes and check the final `git rev-parse HEAD` against the successful [CI run](https://github.com/Hellkryptonium/twiggy-genie/actions). Select that revision for a manual deploy in Render. Keep the existing Gemini key and model on one instance. The optional `GEMINI_REQUESTS_PER_MINUTE` defaults to 12.
2. Wait for Render to report the same revision as live. Run the following from the repository root. The MCP check creates a disposable identity, places a simulated order and cancels it. Its staging records remain in Neon.

```powershell
$base = 'https://twiggy-genie-0e0k.onrender.com'
Invoke-RestMethod "$base/api/health"
pnpm mcp:verify $base
```

3. Use a fresh Delhi non-veg shopper with a ₹300 budget who avoids dairy, gluten and tree nuts. Try **something non veg**, then **more**. Phase 4.1 exhausted the list after the first three names. For a build with P4, use the [updated check](#30-p4-recovery-and-recommendation-variety). Use **meal** then **more** to compare two sets of distinct cards. Follow [the cart check](#17-verify-cart-context) for the ₹277 preview. Declining it must leave the cart intact until a replacement is explicitly selected.
4. Verify one real generation separately. Follow [Try Genie chat](guide.md#try-genie-chat) through the PowerShell function definition with the hosted base URL, then inspect `(Send-TwiggyChat 'Find a crispy dosa').usage`. Look for a model call without an error. Direct chat commands and the MCP smoke test can pass with no provider access.
5. If a stream reports a failure, match the browser reference to `requestId` in Render logs. Check the category, provider status when present, queue and provider durations, attempt count and retry decision. Record sanitized results with the revision. Test saturation with the [local suite](../backend/src/modules/genie/gemini.spec.ts) to preserve hosted quota. Keep physical phone checks separate from local emulation.

## 21. G2 My usual

Hosted verification is pending. G2 uses the existing orders and conversation tables. No migration, seed, new environment variable or MCP schema change is needed.

1. After the manual deployment, repeat the external SDK check in section 20. Use a separate synthetic web account for the [Delhi walkthrough](guide.md#try-my-usual).
2. Check that a new shopper has no usual. After the two orders, ask **My usual from Royal Point**. Check the order count, restaurant, price and empty cart. Refresh and select the card. Check for a fresh preview and a separate approval.
3. With an empty cart, save the peanut exclusion. Check the explanation and the alternatives. Sign in as a different new shopper and confirm that the first account's recommendation is absent.
4. Record the deployed revision, browser and observed results. A successful direct lookup does not verify Gemini connectivity.

## 22. B1 Hinglish

Hosted verification is pending. B1 uses the current database, Gemini configuration and MCP tools.

1. After the manual release, repeat the external SDK check in section 20. Use a fresh synthetic Bengaluru shopper for the [Hinglish walkthrough](guide.md#try-hinglish). Keep the saved budget at ₹1,000 with no saved exclusions.
2. Check the card order after reload. Confirm the ₹286 and ₹572 previews and the blocked ₹858 edit. Check that “Haan” leaves no active approval. Review again and decline with “Nahi, rehne do”. The cart should contain two portions and there should be no new order.
3. With a separate fresh chat, try **Yaar aaj kuch chatpata khane ka mann hai**. This step can use Gemini quota. Check the response's `usage` and `trace` using [Try Genie chat](guide.md#try-genie-chat). Record whether the model asked for clarification or used the discovery tools. Check any prices against the menu and verify that the cart stayed unchanged.
4. Record the revision, browser and results for the direct and live Gemini checks separately. Keep mobile emulation and a physical phone check separate.

## 23. B2 Time of day

Hosted verification is pending. The release uses the existing database, environment variables and MCP contract. The clock override runs only in the local test process.

1. After the manual release, repeat the external SDK check in section 20. Use the [Mumbai profile](guide.md#try-time-of-day) and note the time in India when sending **Suggest a meal**. Compare the cards with the [meal windows](../ARCHITECTURE.md#time-of-day). From 11 PM to 5 AM expect the existing order without a meal-time introduction.
2. Ask for a different meal explicitly. For example, send **Suggest dinner** in the morning. Check the first cards, reload and select the second one. Check its ID or name, restaurant and price against the preview before declining.
3. In a fresh chat, use [Try Genie chat](guide.md#try-genie-chat) to compare `usage` and `trace` for **Suggest a meal** and **Something comforting after a tiring day**. The second can spend Gemini quota. Check prices and the empty cart. Record the deployed revision, local time, browser and results separately from the [fixed-clock run](evaluations.md#b2-time-of-day).

## 24. B3 Voice in and out

Hosted and physical device checks are pending. B3 uses the existing chat route. It adds no environment variable, migration, audio service or MCP tool.

1. After the manual release, repeat the external SDK check in section 20. Open the [Bengaluru walkthrough](guide.md#try-voice-in-and-out) over HTTPS on desktop and a physical phone. Record the revision, browser, device and which of **Speak** and **Listen** are present.
2. With sample phrases only, allow the microphone and say **Find idli**. Compare the transcript before and after editing. Check that the chat stays unchanged until Send. Try **Do kar do** and record what the browser actually heard before checking the quantity. The browser may use a remote speech service.
3. Listen to the suggestions and the preview. Compare the dish order, rupee amounts and delivery estimates with the screen. Try Stop, then start dictating during playback. Check for feedback from the speaker.
4. On a fresh preview, dictate **yes**. Check that Send and Enter cannot place the order, including after deleting a trailing period. Clear the draft and use Decline. Check that the cart remains unchanged. Repeat a normal checkout separately with a typed yes or the existing buttons.
5. Deny microphone permission on a test session and send a typed request. Record recognition errors and audio quality separately from the [automated results](evaluations.md#b3-voice-in-and-out). Keep private speech and account details out of the record.

## 25. B4 Weather

The first hosted check returned ordinary dinner suggestions in Chennai twice. A [separate local lookup](evaluations.md#weather-lookup-diagnostics) saw rain. The old server didn't record the lookup outcome. The 2.5-second timeout and server logs still need a Render check.

1. After deploying, use Chennai, Vegetarian, ₹600, no exclusions and an empty cart. Between 7 PM and 11 PM IST, ask **Suggest something for this weather**. Record the revision, time and first three dishes.
2. Filter Render logs for `WeatherService` and the city. Each lookup records `elapsedMs` and an outcome. A cache hit won't write another entry. Look back 15 minutes for a successful lookup or one minute for a failure.
3. Compare the hint with the [eligible dinner dishes](../ARCHITECTURE.md#weather). Rain can promote Millet Khichdi. Check for the Open-Meteo credit on a weather-based reply and again after reload. A neutral result, a failure or no matching dish can all leave the meal-time ranking in place.
4. Ask **Find biryani**. Check the cards, reload, send **Second one**, verify the preview and decline. These steps should make no new weather request.

| Server log           | What it means                                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `WEATHER_OK`         | A valid report returned a `hint` of `rain`, `hot`, `cool` or `neutral`. A hint alone doesn't establish that a dish matched. |
| `WEATHER_TIMEOUT`    | The lookup hit its 2.5-second limit.                                                                                        |
| `WEATHER_HTTP_ERROR` | Check the HTTP `status`, for example 429.                                                                                   |
| `WEATHER_NETWORK`    | The request or response read failed.                                                                                        |
| `WEATHER_INVALID`    | The JSON, units or values failed validation.                                                                                |
| `WEATHER_STALE`      | The observation was over 16 minutes old or more than a minute ahead of the server clock.                                    |

The log excludes shopper identifiers, addresses, chat text, provider bodies and exception messages. B4 adds no migration, API key, environment variable or MCP tool. The public [Open-Meteo endpoint](https://open-meteo.com/) requires attribution and assumes non-commercial use. Check that the demo still fits the [terms](https://open-meteo.com/en/terms) before release. Open-Meteo warns that shared hosts including Render can hit limits earlier.

## 26. B5 Shared orders

Hosted verification is pending. **Apply [0004_shared_orders.sql](../database/migrations/0004_shared_orders.sql) before deploying the new app.** This migration adds the group, member and item tables and nullable group references on confirmations and orders. The new personal checkout and order memory queries also use those columns. No new environment variables or catalogue reseed are needed.

1. Follow [section 5](#5-release-a-schema-change) from the reviewed revision. Run `pnpm staging:migrate` and `pnpm staging:verify` against the intended Neon branch before the manual Render release. Keep the migration separate from the app start command.
2. After deployment, repeat the external MCP check in section 20 and verify one ordinary personal checkout. Record the revision and results.
3. Follow [Try Shared orders](guide.md#try-shared-orders) with two independent sessions. Open the link while signed out in the second session. Verify the restaurant and the different menus, then change the quantity during review. The owner must review ₹915 again. The friend must never see an approval prompt. Keep invite URLs, cookies and addresses out of screenshots and logs.
4. Check that only the owner can track and cancel. Reload the friend's page after cancellation. Check both personal carts. Record the browser, devices and observed results separately from the [local run](evaluations.md#b5-shared-orders).

## 27. P1 Isolated demo

Hosted verification is pending. [0005_demo_expiry.sql](../database/migrations/0005_demo_expiry.sql) adds a nullable timestamp to `users`. Apply all pending migrations, including B5's [0004](../database/migrations/0004_shared_orders.sql), using [section 5](#5-release-a-schema-change) before deploying this build. No reseed or new environment variables are needed.

1. After the manual Render release, open the app on desktop and in a separate phone browser. Choose **Try demo** in each. Both should reach chat without signup or onboarding.
2. On desktop, follow the [idli example](guide.md#try-the-demo) up to ₹572. On the phone, check the empty cart, send **Find a dosa** and add one result. Approve the desktop order. Check that the phone still shows its own preview and can place its own order with typed **yes**.
3. Reload both trackers. Sign out on the phone and start another demo. Check that its cart and chat are empty and that desktop still has the first order. Verify regular sign-in and repeat the external MCP check in section 20. Record the deployed revision, devices and results separately from the [local checks](evaluations.md#p1-isolated-demo).

## 28. P2 First screen and mobile experience

Hosted verification is pending. P2 uses the existing build and needs no additional migration or environment setting. The spicy search uses the configured Gemini key.

1. Open **Try demo** on a laptop and a physical phone. Before scrolling, check that the text box and all three suggestions are visible. On the phone the cart should be above the conversation and **Start group order** below it.
2. Tap **Try Hinglish**. Check that the draft is editable and nothing is sent. With the phone keyboard open, check whether the text and **Send** remain reachable. Record the browser, phone model and any overlap. The [local Chrome run](evaluations.md#p2-first-screen-and-mobile-experience) used touch emulation.
3. Send the request. Check the first dish, **Add** and the follow-up box. Add a dish, decline, review the cart again and approve the new preview. Check tracking. Start fresh demos for **Find a dosa** and **Spicy under ₹300**. Check the returned dishes against the request and profile. Record any Gemini failure separately from a layout problem.

## 29. P3 Remaining budget and recommendation explanations

Hosted verification is pending. Deploy the web app and API from the same revision. P3 needs no additional migration, key or service.

1. In a fresh demo follow the [Hinglish example](guide.md#try-the-demo). Compare the first card's rating with the other two. On a phone, check the explanation, **Add** and **Send** before scrolling. The second idli should leave ₹314, then ₹28 for two.
2. Decline, reload and check the balance. The previous preview should have no approval controls. Review again and approve the new preview. Check for tracking and ₹600 left.
3. In a new demo follow the [strict limit example](guide.md#check-the-remaining-budget). Compare the collapsed balance with the expanded cart's **Chat limit**. Check that **new chat** keeps the items and restores the saved budget.
4. During the P2 spicy check, compare the price and spice on the returned cards with the explanation. Subtract the chosen price from ₹299. Record the actual dish and balance separately from the [offline run](evaluations.md#p3-remaining-budget-and-recommendation-explanations).

## 30. P4 Recovery and recommendation variety

Hosted verification is pending. P4 uses the existing chat history and MCP tools. Deploy the API and web app together. No new migration or setting is needed for P4.

1. Try the [Delhi search](guide.md#browse-more-dishes) on desktop and a phone. Reload after the first three dishes and choose **Show more**. Check the explanation, restaurant, price and exclusions. Browsing should leave the cart empty.
2. Type **more** again. Compare IDs in the chat responses with both earlier sets. Reload and send **Second one**. Check the dish and restaurant in the preview against the second card on the latest page. Decline and check the cart.
3. Start a fresh demo. Send **Find a dosa** and keep choosing **Show more** until the button disappears. Type **more**. Check that Genie asks before showing other dishes. Choose **Show alternatives** and check the saved restrictions and empty cart. Record hosted results separately from the [local Chrome run](evaluations.md#p4-recovery-and-recommendation-variety).

## 31. P4.1 Error handling and safe retries

Hosted verification is pending. P4.1 needs no new migration or environment variable. Use the same revision for the browser and API.

1. Repeat the [group example](guide.md#try-shared-orders) with two shoppers. With the ₹915 preview visible, take only the owner offline and press **Place order**. Reconnect. Check that the group is still open, the old approval is gone and no approval POST ran. Review again, approve once and check the status in both sessions.
2. Check a fresh login, cart and group read after the service has been idle. Record any connection timeout. The eight-second pool wait has only been checked locally.
3. For a failed API request, match the response’s `X-Request-Id` with the server log. Check the operation, status and elapsed time. For an interrupted checkout, look for the placement event with the same ID. A missing log entry alone doesn’t prove failure. Keep the injected database failure and dropped-response checks [local](evaluations.md#p41-error-handling-and-safe-retries).

## 32. P5 Recent orders

Hosted verification is pending. Deploy the browser and API together. P5 needs no new migration, setting or Gemini key.

1. Open **Try demo** on desktop and in a separate private session on a phone. Check that the first screen makes no `GET /api/orders` request. Open [Recent orders](guide.md#check-recent-orders) in each session. Both lists should be empty.
2. Use **Find a dosa** on desktop. Open the list with a preview waiting and check that the same approval still works. Approve once. Compare the restaurant, item, price and short reference with the order you placed. Choose **Track order**, then reload and reopen the panel.
3. The phone should still show an empty list. Place a different order there, then choose **Refresh** on desktop. Check that each session has just its own order. Sign out on the phone and start a new demo. The list should be empty again.
4. Repeat the [group checkout](#31-p41-error-handling-and-safe-retries) in two sessions. Choose **Back to Genie** and check that only the owner has the ₹915 group receipt. Keep the [failed chat write](evaluations.md#p5-recent-orders) test local.

## 33. P5.1 Failure and recovery testing

Hosted verification is pending. P5.1 needs no new migration or setting. Keep the [database faults and forced session expiry](evaluations.md#p51-failure-and-recovery-testing) local.

1. With a personal preview open, take the browser offline and choose **Place order**. Check for one message saying nothing was sent. Reconnect, open the cart on mobile and choose **Review order**. Chat and cart should be available without separate retries. Confirm in Network that reconnecting sent no approval.
2. Repeat after the service has been idle. Check whether **Recent orders** loads and whether a fresh review succeeds. Record any delay or timeout separately from the local Chrome results. Keep cookies and private order details out of the notes.

## 34. Cart limits and chat updates

Hosted verification is pending. Before the manual Render deployment, apply all pending migrations through [0006_cart_limits.sql](../database/migrations/0006_cart_limits.sql) using [section 5](#5-release-a-schema-change). From Phase 4.1 that includes 0004 and 0005. The new column is nullable. Existing personal carts start with their saved profile limits. No reseed or new setting is needed.

1. With a temporary Bengaluru profile and ₹1,000 saved, add D0005 through MCP with `max_total` set to 600. Reconnect. Check that two portions fit, three fail and the preview still shows ₹572. Remove the item and check that the budget returns to ₹1,000.
2. In a fresh demo, send **Find a dosa**, **Show more**, then **Anything other than dosa**. Verify the next page too. Review one item from the cart and decline in chat. Check that neither place button remains.
3. Review again, approve in the cart and check the receipt. Choose **Clear chat**, confirm deletion and reload. The receipt should remain in **Recent orders**. Repeat on mobile. Keep the hosted result separate from [local automation](evaluations.md#checkout-and-conversation-update).

## 35. P6 chat controls

The [local P6 checks](evaluations.md#p6-chat-controls) used Chrome. After deployment, try **Find idli under 600** and **Second one** with the Bengaluru demo. Choose **New chat** on the ₹286 preview. Check that the earlier messages remain, the cart shows ₹314 left and checkout needs a fresh review. Confirm **Clear chat** and reload. Expect an empty conversation and the same cart. Repeat on a phone. P6 adds no migration or setting.
