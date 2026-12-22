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
2. Use the name `twiggy-genie-staging` if available. Select Node, Singapore and branch `main`. Leave **Root Directory** blank so the build sees the pnpm workspace and both packages.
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
