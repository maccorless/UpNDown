# Deployment Guide

One Docker image runs on both Railway and Skiff. The server also serves the built client, and the client
connects to the page's own origin, so there is no client service and no `VITE_SOCKET_URL`.
The platform is chosen with env vars on the service, not in code.

## 1. Configuration

| Variable | Required | Notes |
|----------|----------|-------|
| `DEPLOY_TARGET` | recommended | `skiff` or `railway`. Sets the default for `TRUSTED_PROXY_HOPS` (skiff `2`, railway `1`). Unset gives `0`. |
| `ALLOWED_ORIGINS` | yes | Exact public URL(s) of the app, comma-separated, e.g. `https://upndown.up.railway.app`. The server refuses to start in production without it. |
| `ROBOT_PAUSE_MS`, `ROBOT_PAUSE_JITTER_MS`, `ROBOT_PAUSE_ROBOTS_ONLY_MS` | no | The pause after each robot step (every card it plays, and its end of turn), so other players (people, and robots re-marking their piles) can react first. At a table with a person: `ROBOT_PAUSE_MS` plus a random 0 to `ROBOT_PAUSE_JITTER_MS` (default 800 and 800, so 0.8 to 1.6 seconds), unless the host chose a pause in the table settings, which replaces both. At a table of robots only: `ROBOT_PAUSE_ROBOTS_ONLY_MS` (default 150). Each is milliseconds from 0 to 30000; anything else keeps the default. |
| `ROBOT_BRAIN`, `HINT_BRAIN` | no | Set to `heuristic` to make robots, or hints, use the written strategy instead of the trained network (robots mark piles either way). The models are `packages/engine/models/robot.json` and `hint.json`, found by walking up from the server; `ROBOT_MODEL_PATH` and `HINT_MODEL_PATH` override the location. Solitaire hints are worked out in the browser and these settings do not affect them: the client build carries `hint.json` and `solo-brain.bin` (the solitaire robot for cards 2 to 99 with a hand of 7 or 8, about 8 MB) under `/models`, as links to the files in `packages/engine/models`. The browser downloads `solo-brain.bin` only when such a solitaire game starts or is resumed with hints on, or at the first hint if that failed, and `hint.json` only when a hint needs it. Robot files, and the games each is for, are listed in `apps/client/src/solo-robot.ts`. A missing or unreadable model is logged at start (`robots.brain`, `hints.brain`) and the written strategy is used. |
| `TABLE_ROBOT` | no | Set to `off` to go back to the `robot.json` robot at every table. By default a table of two with a hand of 7 (the exact rules are in `GAME_MECHANICS.md`, Robots) uses the stronger table robot, whose file is `packages/engine/models/table-two.bin` (about 10 MB, in the image, never served to browsers); `TABLE_ROBOT_PATH` overrides the location. Larger tables of mostly robots with wild cards or at Hard use a second one, `table-many.bin` (the same size; `TABLE_ROBOT_MANY_PATH`). `ROBOT_BRAIN=heuristic` switches it off too. Each runs in one worker thread of its own, started with the first such game, which takes about 55 MB of memory and up to one processor core while robots think (at most 250 ms a step). Logged as `robots.table` at start; a missing or unloadable file is logged at `warn`, and the older robot plays. |
| `TRUSTED_PROXY_HOPS` | no | Overrides the `DEPLOY_TARGET` default. Number of reverse proxies in front of the server, used to find the real client IP in `X-Forwarded-For` for per-IP limits. Too low makes users share one limit. If the real chain is shorter than the number set (the direct platform address, or a request that skipped a proxy), the connection itself is used, so visitors share one limit and cannot choose their own address. The address is not logged; to check a setting, temporarily add `clientIp` back to the `socket.connected` log line in `apps/server/src/index.ts`, connect once, and compare. |
| `PORT` | no | Set by the platform. The image defaults to `8080`; without the image (local dev) the server uses `3001`. |
| `DATABASE_URL` | no | Postgres connection string (Railway: `${{Postgres.DATABASE_URL}}`, the private-network URL). With the four variables below it turns on optional Google login and saving of games in progress (`live_games`), which needs login configured too. The server applies its schema migrations at startup, and retries the connection if the database is not answering. Leave unset on Skiff: guest play only, and a restart clears games. |
| `PUBLIC_BASE_URL` | with login | The one address login works on, an origin with no path or trailing slash, e.g. `https://upndown.cloud`. `http` is accepted only for localhost. |
| `AUTH_STATE_SECRET` | with login | 32+ random characters, e.g. `openssl rand -base64 32`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | with login | From the Google Cloud OAuth client. Treat the secret like a password. |
| `LEGACY_HOST` | no | Old address whose page loads redirect (302) to `PUBLIC_BASE_URL`, keeping the path and query so invite links survive. Defaults to Railway's `RAILWAY_PUBLIC_DOMAIN`, but on this project that variable is `upndown.cloud` itself (the canonical host never redirects to itself), so the redirect stays off until you set `LEGACY_HOST=upndown-server-production.up.railway.app`. |
| `LAST_TEN_KEY` | for UpNDown Daily | Unlocks the ten years of daily puzzles in `packages/engine/puzzles/last-ten-bank.enc` (they are locked because this repository is public). Without it a production server has only the few open puzzles, until 6 January 2027, and the log says `last_ten.first_weeks_only`; a development server repeats them. The owner's page `/daily/stats` says until when the server has puzzles. Never commit it. If it is lost, a new bank must be made. |
| `LAST_TEN_COUNTING` | no | Exactly `on` counts UpNDown Daily visits, starts, finishes, shares and returns as daily totals, with nothing about who. Off by default. Totals survive a restart only where the login database is connected. |
| `LAST_TEN_STATS_KEY` | no | 20+ characters. Opens `GET /api/last-ten/counts?days=90` with `Authorization: Bearer <key>`. Unset, that address does not exist. The same key opens `GET /api/last-ten/grading`. |
| `DATABASE_URL` (again) | for UpNDown Daily's calendar on every device and its fastest five | Plays by player are kept only where the login database is connected; otherwise the page has the browser's own calendar and no list. After a deployment, `GET /api/last-ten/address` must show your own public address and never a proxy's: it decides who shares a place on the list. `null` means it could not be told, and the rule of one play per connection is not applied. |
| `OWNER_EMAIL` | no | The Google address that may open the statistics pages, `/stats` (the full game) and `/daily/stats` (UpNDown Daily). Needs login. The first visit asks Google for the address, compares it, and marks the account; the address itself is not kept. Unset, nobody can open the page. Changing it shuts out the account before. |
| `LAST_TEN_FEED_KEYS` | no | Partner sites that may take the feed, `name:key,name2:key2`, each key 20+ characters. See `docs/last-ten-feed.md`. |

`TRUSTED_PROXY_HOPS` matters more with login: the sign-in routes are rate limited per client address. Measured 14-Nov-2026 (when the address was still logged): with the Railway default of 1 the logged address was Railway's edge, and with 2 to 5 it was Cloudflare's, on both `upndown.cloud` and the `.up.railway.app` address, so unrelated players share a limit bucket. A value too low fails safe (a shared bucket). A value higher than the real number of proxies lets a client pad `X-Forwarded-For` so the entry picked is one it wrote (security audit, 21-Dec-2026): set it to the measured number. As a backstop, every per-address limit also has a server-wide limit of ten times it, which holds however the address is spoofed: see `apps/server/src/client-ip.ts`. The code accepts 0 to 5, so a larger value stops the service from starting. Decision: leave it at 5 for now. The address is no longer written to the logs.

Login is on only when all five of `DATABASE_URL`, `PUBLIC_BASE_URL`, `AUTH_STATE_SECRET`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set and the database answers. Otherwise the server logs `auth.disabled` with the reason (variable names only) and everyone plays as a guest. `GET /api/auth/config` reports the state.

The image already sets `NODE_ENV=production` and `CLIENT_DIST_DIR`. Health check path: `/health`.

## 2. Railway

1. Create one service from the repo (this project's service deploys automatically on every push to GitHub `main`). Railway detects the root `Dockerfile` and uses it, so no build or start command is needed. Do not set custom ones.
2. Generate a public domain.
3. Set `DEPLOY_TARGET=railway` and `ALLOWED_ORIGINS=https://<that-domain>`.
4. Set the health check path to `/health`.

Changing a variable redeploys the service. Rollback: Railway "Deployments" history, pick the previous healthy deployment and redeploy it.

## 3. Skiff

1. Add the component from the repo (the root `Dockerfile` is used).
2. Set variables `DEPLOY_TARGET=skiff` and `ALLOWED_ORIGINS=https://<component-url>`.
3. Skiff promotes the same image from dev to production, so set `ALLOWED_ORIGINS` separately per environment.
4. Deploy, then run `verify_deployment`.

Rollback: use the Skiff `rollback` action on the component.

## 4. Local dev

Run server and client separately (see `CLAUDE.md`). `CLIENT_DIST_DIR` is unset, so the server serves no client and Vite
serves it on `:5173`. Dev builds connect to `http://localhost:3001`.

To point a production build at a different server, set `VITE_SOCKET_URL` at build time. It is not needed on either platform.

## 5. Post-deploy verification

1. Open the app URL.
2. Create a multiplayer game.
3. Open a second browser or tab and join.
4. Start the game and play cards.
5. Confirm `/health` returns `ok: true`.
6. Open `/daily`, and check the log says `last_ten.ready` with 3752 puzzles.
7. Confirm server logs show structured events (`game.created`, `game.joined`, etc.) (the client address is deliberately not logged).

## 6. Migrating an existing two-service Railway project

1. Point the server service at the Dockerfile build: clear its custom build and start commands.
2. Add `DEPLOY_TARGET=railway`; set `ALLOWED_ORIGINS` to the server service's public URL, the one users will now open.
3. Delete the `upndown-client` service. Old client URLs stop working.
