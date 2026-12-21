# Twiggy Genie

Food ordering via an AI assistant and authenticated MCP (planned).

## Status
Initial setup in progress. No commerce, MCP, or agent features are implemented yet.

## Planned stack
- Backend: NestJS and TypeScript
- Frontend: React and Vite
- Database: PostgreSQL and Drizzle
- CI: GitHub Actions
- Hosting: Render

## Layout
- backend/ - API and tests
- frontend/ - web client
- database/ - schema, migrations, and seed
- docs/ - project notes

## Backend health scaffold

Requires Node.js and pnpm. From the repository root:

Install: `pnpm --dir backend install`

Start: `pnpm --dir backend start:dev`

GET `http://localhost:3000/api/health` returns `{"status":"ok"}`. This is a liveness check only; it does not check dependencies.

Tests: `pnpm --dir backend test` and `pnpm --dir backend test:e2e`.

Build: `pnpm --dir backend build`.

Documentation: [Architecture](docs/ARCHITECTURE.md) and [Roadmap](docs/roadmap.md).