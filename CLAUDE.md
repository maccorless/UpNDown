# CLAUDE.md — UpNDown Project Guide

This file is read by Claude Code at the start of every session. Keep it accurate and up-to-date.

---

## Project Overview

**UpNDown** is a cooperative card game with:
- A **Solitaire mode** (fully client-side; no server needed)
- A **Realtime multiplayer mode** (Socket.IO, server-authoritative)
- A **shared TypeScript engine** that encodes all game rules deterministically

The server never trusts the client — all game-state transitions happen in `packages/engine` and are applied by `apps/server`.

---

## Monorepo Layout

```
UpNDown/
  apps/
    client/          React + Vite + TypeScript UI
    server/          Node.js + Express + Socket.IO game server
  packages/
    engine/          Pure game rules & state transitions (no I/O); puzzles/ holds UpNDown Daily's (mostly locked)
    profile/         Pure statistics & achievements over saved game rows (client & server)
    shared-types/    DTOs, Zod schemas, default settings (shared by client & server)
  reddit/            UpNDown Daily as a Reddit app (own package.json, not a workspace)
  tools/
    last-ten-check/  Second solver, written separately in Python; confirms one answer per puzzle
    last-ten-book/   Printable puzzle book
  tests/
    e2e/             Playwright smoke + accessibility tests
```

---

## Tech Stack

| Layer        | Technology                        |
|--------------|-----------------------------------|
| Client       | React 18, Vite, TypeScript        |
| Server       | Node.js 20+, Express, Socket.IO 4 |
| Game logic   | Pure TypeScript (packages/engine) |
| Shared types | Zod schemas + TS interfaces       |
| Unit tests   | Vitest                            |
| E2E tests    | Playwright + axe-core             |

---

## Key Commands

```bash
# Install
npm install

# Dev (two terminals)
npm run dev --workspace @upndown/server
npm run dev --workspace @upndown/client -- --host 127.0.0.1 --port 5173

# Test (always run before committing)
npm run test                          # all workspaces
npm run test --workspace=apps/client  # client only
npm run test --workspace=apps/server  # server only

# Type-check
npm run typecheck

# Lint
npm run lint

# Build
npm run build:client
npm run build:server
```

---

## Before Every Commit

1. **Run `npm run test`** — all tests must be green. Never commit with failing tests.
2. **Run `npm run typecheck`** — zero TypeScript errors required.
3. **Bump the version** in `apps/client/src/version.ts`:
   - Increment by **0.01** unless Ken specifies a larger jump.
   - Format: `'1.00'`, `'1.01'`, `'1.02'`, …
4. Write a clear commit message summarising *why*, not just *what*.

---

## Version Numbering

The app version lives in **one place only**:

```
apps/client/src/version.ts
```

```ts
export const APP_VERSION = '1.00';   // ← bump by 0.01 each commit
```

It is displayed in the upper left corner of every screen (`VersionTag.tsx`; not in the embed or on Reddit) and in the lower-right corner of the Settings dialog. Do **not** use `package.json` version fields for display purposes — those follow npm semver conventions which are unrelated.

---

## Architecture Rules

### Shared Types (`packages/shared-types`)
All interfaces shared between client and server belong here:
- `JoinableGameSummary`, `JoinLookupSummary`
- `defaultMultiplayerSettings`, `defaultSolitaireSettings`
- All Zod payload schemas (validate at the server boundary)
- Do **not** duplicate type definitions across workspaces.

### Engine (`packages/engine`)
- **Pure functions only.** No I/O, no side effects, no `Date.now()` in hot paths.
- Exports `emptyPlayerStats()` — import from here, don't redefine it.
- All game state transitions go through `transitions.ts`.

### Server (`apps/server`)
- `game-manager.ts` — in-memory room/game state. Games being played are also saved to Postgres (`live/`) where a database is connected, and restored on start; with no database a restart wipes all games.
- `index.ts` — all Socket.IO event handlers live here. Every event must:
  1. Pass through the **rate limiter** (`checkRateLimit`)
  2. Be validated with the appropriate **Zod schema** before touching game state
  3. Respond via the **ack callback** (`ok: true | false`)
- Rate limits are defined in `eventRateLimits` at the top of `index.ts`. Every `socket.on` event must appear in that map.

### Client (`apps/client`)
- `App.tsx` is ~1,700 lines (monolithic — known tech debt; GameBoard, SettingsDialog, the end-game screens, Landing, the socket hook, the lobby screens, the confirmation modals, URL and storage helpers and small hooks are already out). A full decomposition plan lives in `APP_DECOMPOSITION_PLAN.md`. Do **not** make it larger. When adding new UI, prefer extracting a component or hook first.
- `sounds.ts` — audio side effects only, no game logic.
- `App.css` — single stylesheet, scoped with class names. No CSS modules or Tailwind.

---

## Important Files Reference

| File | Purpose |
|------|---------|
| `apps/client/src/version.ts` | **Single source of truth** for app version |
| `apps/client/src/App.tsx` | Client root: app state and handlers (monolithic — see decomp plan) |
| `apps/client/src/App.css` | All client styles |
| `apps/client/public/how-to-play.html` | In-app "How to Play" page (linked from landing screen) |
| `apps/server/src/game-manager.ts` | In-memory game rooms + all game operations |
| `apps/server/src/index.ts` | Socket.IO server, rate limiting, event routing |
| `packages/engine/src/transitions.ts` | Card plays, turn logic, win/loss evaluation |
| `packages/engine/src/rules.ts` | Card play legality checks |
| `packages/engine/src/init.ts` | Game initialisation (deck, hands, piles) |
| `packages/shared-types/src/game-types.ts` | All shared interfaces + default settings |
| `packages/shared-types/src/schemas.ts` | Zod validation schemas for socket payloads |
| `apps/client/src/last-ten/` | UpNDown Daily, the daily puzzle: one component, a `LastTenHost` per place (site, embed, Reddit). Its own page (`last-ten.html`) |
| `apps/server/src/last-ten/` | Its API, link previews, pictures, embed, feed, anonymous totals, and plays by player with the fastest five (`plays.ts`, `address.ts`; Postgres only), and the owner's statistics (`stats-page.ts`) (`mountLastTen`) |
| `apps/server/src/play-stats/` | The full game's statistics: anonymous totals (`play_counts`, `POST /api/play-count`) and the owner's page `/stats`. `owner-page.ts` holds what it shares with `/daily/stats`. What it shows must match `privacy.html` |
| `packages/engine/src/last-ten.ts` | Its rules, solver and play; `last-ten-grade.ts` predicts difficulty |
| `APP_DECOMPOSITION_PLAN.md` | 8-phase plan to break up App.tsx — **plan only, no code** |
| `GAME_MECHANICS.md` | Full game rules reference — keep in sync with code |
| `requirements.md` | Feature requirements — keep in sync with implemented behaviour |
| `DEPLOYMENT.md` | Production deployment steps |
| `OPERATIONS.md` | Runtime ops (logs, restarts, env vars) |

---

## Documentation Sync Rule

Whenever a game rule, setting constraint, socket event, or player limit changes in code, **also update** `GAME_MECHANICS.md` and `requirements.md` in the same commit. These docs were rewritten in the March 2026 code-review cleanup to match the actual implementation — don't let them drift again.

---

## Multiplayer Socket Protocol

All socket events use an **acknowledgement pattern**:

```ts
// Server sends:
ack({ ok: true, data: { ... } })
// or
ack({ ok: false, error: 'Human-readable message' })

// Client checks:
if (!response.ok) { /* handle error */ }
```

Key events: `game:create`, `game:join`, `game:rejoin`, `game:rejoinMine`, `game:mySeats`, `game:lookup`, `game:listJoinable`, `game:start`, `game:playCard`, `game:endTurn`, `game:undoPlay`, `game:endGame`, `game:playAgain`, `game:updateSettings`, `game:leave`, `game:kickPlayer`, `game:setReaction`, `game:setAutoMark`, `game:cardLookup`, `game:fullMonty`, `game:hint`, `game:skip`, `game:trade`, `game:addRobot`, `game:removeRobot`, `game:createInvite`, `game:requestJoin`, `game:resolveJoin`.

Server-push events (no ack): `server:ready`, `game:updated`, `game:reactionsUpdated`, `game:reactionNotice`, `game:specialPlay`, `game:cheatUsed`, `game:kicked`, `game:joinRequest`, `game:joinRequestCancelled`, `game:joinResolved`.

---

## Game Constraints (v1)

| Setting | Value |
|---------|-------|
| Players | 2–6 (multiplayer), 1 (solitaire) |
| Hand size | 5–11 cards (default 7) |
| Card values | 2–99 (default range) |
| Min cards per turn | 2 (default) |
| State persistence | In memory; games being played are also saved to Postgres where a database is connected (every table with nobody connected is kept 7 days after the last move; when the server is full, the one left alone longest makes room) |

---

## Test Baseline

```
apps/client:          620 tests across 70 files — must all pass
apps/server:          643 tests across 66 files (58 more need Postgres) — must all pass
packages/engine:      243 tests across 22 files — must all pass
packages/profile:     81 tests across 6 files — must all pass
packages/shared-types: 67 tests across 7 files — must all pass
```

If a test is non-trivially broken and cannot be fixed in the same PR, leave a `// TODO:` comment explaining why — never delete a test silently.

---

## UpNDown Daily: never publish the coming puzzles

It was first called Last Ten. Files, code, settings, tables and `/api/last-ten` keep that name; everything people see says UpNDown Daily, at `/daily`. `/last-ten` addresses must keep working: they have been shared.

This repository is public. The coming years' puzzles are here only locked (`packages/engine/puzzles/last-ten-bank.enc`), and `LAST_TEN_KEY` is never committed. No route, page, feed (except to a partner, 14 days ahead) or log may show a puzzle before its day. `last-ten-open.txt` is readable by anyone: never add a day to it that has not come. `packages/engine/tools/last-ten-swap.ts` replaces days that have been seen. Changing the bank changes the days people have already been promised: only ever replace puzzles whose day is well ahead.

---

## Known Tech Debt (do not add to without discussion)

1. **`App.tsx` is ~1,700 lines.** Decomposition plan: `APP_DECOMPOSITION_PLAN.md`. Execute one phase at a time with a full test gate between phases.
2. **Persistence only where a database is connected.** Without one (Skiff) a restart loses all active games.
3. **Sign-in is optional and only where configured.** Google sign-in with server sessions (`apps/server/src/auth`) exists only where `DATABASE_URL`, `PUBLIC_BASE_URL`, `AUTH_STATE_SECRET`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. At a table a player is identified by their socket ID; a seat is taken back with its rejoin token or, signed in, by account.

---

## Commit & Push Convention

- Commit message: imperative mood, 72-char subject line, body explaining *why* if non-obvious.
- Always include `Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>` when Claude made the changes.
- Always push to `origin main` after a user-approved commit.
- Never force-push to `main`.
