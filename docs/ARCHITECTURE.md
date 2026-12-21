# Architecture

Components and principles describe the intended design; the current scaffold is noted below.

## Components
- React/Vite client for the Genie interface.
- NestJS backend for commerce, authentication, and guardrails.
- PostgreSQL with Drizzle for persistent data, schema, migrations, and seed.
- Authenticated remote MCP interface exposing the same commerce operations.
- Render deployment is planned.

## Principles
- Isolate data by user; enforce dietary and allergen rules in code.
- Require a valid preview and explicit confirmation before placing an order.
- Test behavior and MCP interoperability before expanding features.

## Current scaffold

The NestJS backend is a modular monolith. `backend/src/modules/health` owns the health endpoint; `main.ts` and `app.module.ts` provide root wiring.

`backend/src/common` reserves shared filters, guards and interceptors. `config`, `database` and `integrations` are placeholders for future backend concerns; they do not yet implement those features.

The root `database` directory is reserved for schema, migrations and seed data. The frontend and CI are not yet scaffolded.