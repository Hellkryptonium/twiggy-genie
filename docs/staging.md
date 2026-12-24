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
2. Use the [README example](../README.md#try-discovery) with the public HTTPS origin. Obtain a new token through `POST /api/eval/token`. Local tokens belong to a different database.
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

The [Gemini smoke test](../README.md#check-genie-locally) and [evaluation runner](evaluations.md) run locally. Render can still serve REST and MCP without a Gemini key. For live chat, set `GEMINI_API_KEY` in Render's server environment and optionally set `GEMINI_MODEL`. Keep the key out of `.env.staging`, frontend builds and CI.

After a manual release, repeat the public SDK check above. Use the [chat example](../README.md#try-genie-chat) with the Render origin and a fresh staging web session. Confirm a search, a cart edit, a preview and a separate yes. Record the SHA and result. Each model call consumes quota. Review usage limits before opening public access.

Before approving, [read the history](../README.md#resume-a-conversation) from the same session. Verify the current total and pending reply ID against the latest preview. A separate login for the same account should return the transcript with `pending: null`. A cart edit should invalidate the old reply ID. Use synthetic messages because transcripts persist in PostgreSQL. Keep automated evaluation traffic on Docker.

F16.3 needs no additional migration or environment variable. On a fresh Mumbai nonvegetarian profile with an empty cart and a ₹1,000 budget, try [the quantity and alternatives walkthrough](../README.md#check-quantity-and-alternatives). Verify the two-portion preview, the read-only search and that accepting other suggestions leaves the cart unchanged. Run `pnpm gemini:verify` locally before a paid evaluation. An HTTP 402 indicates a Gemini billing problem. A working quantity preview alone does not verify model access.

F16.4 uses the same migration and environment. After a manual deploy, run the [Delhi example](../README.md#check-an-unavailable-order) against the Render origin. Check the empty cart after “yes” and the two-portion preview after selection. Use a separate free-form search to verify Gemini because this recovery path uses only MCP.

F16.5 needs no additional migration, configuration or seed change. After a manual deploy, use [Check direct searches](../README.md#check-direct-searches) with a fresh staging account. Verify the MCP trace and empty usage list for both searches. Check Gemini separately with “Find a crispy dosa” and inspect the returned usage.

F16.6 needs no new environment variable or migration. The shared pause lives in memory on the current Render instance. If a provider limit occurs, check the [chat error code and wait time](../README.md#when-gemini-is-slow-or-busy), then try “Find a dosa” during the pause. Check the cart before requesting a fresh preview. Use the [local failure tests](evaluations.md#f166-provider-failures) to simulate errors without exhausting staging quota.

F16.7 is a [local comparison](evaluations.md#f167-flash-lite-comparison). It needs no migration or new variable. A manual model change on Render uses the existing `GEMINI_MODEL` setting. After a change, check `usage.model` on a free-form request and verify a separate preview and approval. Keep the previous model ID available for rollback.

F16.7.1 selects `gemini-3.5-flash-lite` by default. During the manual Render release, change an existing `GEMINI_MODEL=gemini-3.1-flash-lite` override to `gemini-3.5-flash-lite` or remove the override to inherit the default. No migration or reseed is required. After deployment, verify the model on a free-form search. Then repeat [the allergy check](../README.md#check-an-allergy-conflict) on a fresh session. The refusal should use zero model calls. The local switch leaves Render untouched.

F16.8 uses the tracked `twiggy_genie_v1/dishes.json` at startup for explanations. Keep the repository root and v1 seed in the deployment. No new variable or migration is needed. After the manual release, use a fresh Bengaluru profile excluding peanut and ask “Could I get some lemon rice for lunch?” Expect an explanation naming peanut and no cart change. Keep the [full rehearsal](evaluations.md#f168-live-rehearsal) on Docker.

### F18.1 web preview

The existing Render commands build `frontend/dist` and start NestJS. Keep the same service, public `BETTER_AUTH_URL` and `/api/health` check. F18.1 adds no migration or frontend environment variable. Never expose server secrets through `VITE_*`.

After a manual deployment, check the illustration and **Connected** status. Refresh a missing page and use its link home. Confirm that `/api/health` still serves JSON, `/api/missing` returns 404 and an unauthenticated `/mcp` request returns 401. A green health check alone cannot show whether the frontend build was included.

### F18.2 and F18.3 browser accounts and onboarding

Keep the existing server-side `BETTER_AUTH_SECRET` and set `BETTER_AUTH_URL` to the exact public HTTPS origin. Neither change needs a new environment variable, migration or seed step. Deploy the web app and API together so the first-save guard is active.

1. After a manual release, open `/` in incognito. Expect `/login`. Open `/signup` directly and refresh it to check the production page fallback.
2. Create a test account with unique credentials. Reload `/onboarding`. The session should survive. A profile 404 is expected until setup.
3. Follow the [Bengaluru example](../README.md#try-the-web-preview) with a synthetic address. Saving writes a profile to staging. Confirm the city appears and the restaurant results respect the saved limits. Reopening `/onboarding` should return to the home page.
4. Enter a draft, sign out and reload. Verify that the sign-in form returns. Try a wrong password, then the correct one. The old draft should be gone and the saved profile should remain.
5. If sign-in fails, check the origin and HTTP status. Keep cookies, secrets, addresses and response bodies out of screenshots and logs.

### F18.4 preference edits

Deploy the frontend and API together. This change needs no new environment variables or migration. The editor uses the `ETag` returned by `GET /api/profile` and sends it back in `If-Match`.

1. Choose **Edit** beside **Food profile** in two tabs on the same test account. Confirm the saved city, address, diet, allergens and budget. Change the budget in the first tab, cancel and reopen. The original amount should remain.
2. Save a different budget in the first tab. Try saving the older form in the second. Expect HTTP 412 and a message to refresh. Reload and check the newer budget.
3. Sign out and use another test account. Check that the previous address and exclusions are gone. An account without a profile should go to setup even on a direct visit to `/preferences`.
4. Before release, run the [local profile and checkout tests](../README.md#try-the-web-preview) against Docker. They cover the pending Genie approval and the REST confirmation. The browser checkout controls are planned for F19.2.

### F18.5 signed-in layout

Deploy the UI and API together for the cart account check. No migration, seed or environment change is needed for this step.

1. Sign in with a test account. Check the city, diet, budget and exclusions against the saved profile. The home page should omit the street address.
2. On desktop, check the cart beside the draft. On a phone, expand **Your cart** above the draft and find **Food profile** below it. Type a draft and choose **Refresh cart**. The text should remain.
3. Compare the cart with `/api/cart` in the same browser. On a fresh account expect an empty cart. With an existing cart, check the line totals and restrictions. The [populated cart walkthrough](../README.md#check-the-signed-in-cart) uses local Docker.
4. Sign out and use a second test account. Confirm that the previous cart, preferences and draft are gone. Keep session cookies and profile IDs out of shared logs.

### F18.6 account journey

Run [`pnpm account:verify`](../README.md#verify-the-account-journey) locally before release. The check uses Docker and a temporary local server. It does not verify Render or a physical phone. Deploy the API and web build together. F18.6 adds no database migration or staging configuration.

1. On desktop and a phone, start with fresh private sessions. Visit `/Preferences/` while signed out and expect `/login`. Use separate test accounts with synthetic addresses.
2. Sign up, reload during onboarding, save a profile and verify it after refresh. Cancel an address change, reopen the editor and confirm the original value. Save a new budget and check the home page.
3. Type a draft, refresh the cart and verify the draft survives. Sign out, reload and use Back. Private pages should stay inaccessible. Sign in again and verify the saved preferences and a blank draft.
4. For the account-switch case, leave setup unfinished in one tab. Sign out in a second tab and sign up as a different shopper. The first tab should reset on refocus. If the stale form submits before the refresh, expect HTTP 409. The new shopper must still have an empty setup form.
5. Check the deployment logs for Better Auth’s shared rate-limit warning. It appeared on the local loopback server. Verify how the hosting proxy identifies clients before changing trusted proxy settings.
