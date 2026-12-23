# UpNDown

UpNDown is a cooperative card game with:
- Solitaire mode (client-only)
- Realtime multiplayer mode (Socket.IO, server-authoritative)
- Shared TypeScript engine for deterministic game rules

## Tech Stack

- Client: React + Vite + TypeScript (`apps/client`)
- Server: Node.js + Express + Socket.IO (`apps/server`)
- Shared packages:
  - `packages/engine` (rules/transitions)
  - `packages/shared-types` (DTOs/schemas)
  - `packages/profile` (statistics and achievements from saved game rows)
- Tests:
  - Vitest (unit/integration)
  - Playwright + axe (e2e smoke/accessibility)

## Monorepo Layout

```text
UpNDown/
  apps/
    client/
    server/
  packages/
    engine/
    profile/
    shared-types/
  tests/
    e2e/
```

## Prerequisites

- Node.js 20.19+
- npm 10+

## Local Development

Install dependencies:

```bash
npm install
```

Start server:

```bash
npm run dev --workspace @upndown/server
```

Start client (new terminal):

```bash
npm run dev --workspace @upndown/client -- --host 127.0.0.1 --port 5173
```

Open `http://127.0.0.1:5173`.

## Scripts

- `npm run lint`
- `npm run typecheck`
- `npm run test`
- `npm run test:unit`
- `npm run test:integration`
- `npm run test:e2e:smoke`
- `npm run build`
- `npm run build:server`
- `npm run build:client`

## Environment Variables

Server (`apps/server/.env`):
- `PORT` (default `3001`)
- `NODE_ENV` (`development|test|production`)
- `ALLOWED_ORIGINS` (comma-separated origins, required in production)
- `DEPLOY_TARGET` (`skiff|railway`, sets the default `TRUSTED_PROXY_HOPS`; see `DEPLOYMENT.md`)
- `TRUSTED_PROXY_HOPS` (overrides the `DEPLOY_TARGET` default)
- `CLIENT_DIST_DIR` (optional; serve the built client from the server)
- `ROBOT_PAUSE_MS`, `ROBOT_PAUSE_JITTER_MS`, `ROBOT_PAUSE_ROBOTS_ONLY_MS` (optional robot timing; defaults 800, 800, 150)
- `DATABASE_URL`, `PUBLIC_BASE_URL`, `AUTH_STATE_SECRET` (32+ characters), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (optional, all together: Google sign-in, accounts, saved results and saving games in progress to Postgres)

Client (`apps/client/.env`):
- `VITE_SOCKET_URL` (optional; dev builds default to `http://localhost:3001`, production builds to the page's own origin)

See:
- `apps/server/.env.example`
- `apps/client/.env.example`

## Deployment

Deployment and runtime docs:
- `DEPLOYMENT.md`
- `OPERATIONS.md`

## Current Production Model

- Multiplayer state is in memory. Where a database is connected (the sign-in variables above), games being played are also saved to Postgres and restored after a restart; without one a restart clears active games.
- Settings are kept in localStorage on the client; for a signed-in player they also follow the account.
