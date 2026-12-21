# UpNDown — Backlog & Future Improvements

This document tracks what has been built and what is planned next.

---

## ✅ Recently Implemented

| Feature | Notes |
|---|---|
| Solitaire client-side engine | All solitaire logic runs in the browser; no server round-trip |
| In-memory multiplayer server | Socket.IO + in-memory game state. Postgres is optional: with it, games in progress survive a restart (`live_games`) |
| Undo within turn | One-card-at-a-time undo; stack clears on end turn |
| Foundation pile reactions | 👍 ❤️ 🔥 per pile; clears on your next turn start |
| Turn sequence display | Dot strip with "Your turn in X" countdown |
| Special play animation | Backward-10 triggers golden flash + floating label for all players |
| End game confirmation | Custom modal replaces browser confirm() |
| Player kick (lobby) | Host can remove players; kicked player gets a notification |
| Card lookup cheat | Now the "Card seeker" cheat (Ctrl/Cmd-P): where a card is; only the asker sees the answer (`apps/client/src/SettingsDialog.tsx`) |
| Settings dialog redesign | Grouped native dialog: presets with a Custom state, segmented hand size and turn minimum, highest-card slider, typeable Advanced field, read-only summary for non-hosts |
| Difficulty presets | Trivial / Easy / Normal / Hard buttons above settings grid |
| Player colours | Six distinct colours assigned by seat; shown on turn dots, player list, reactions |
| Unplayable card dim | Cards with no legal move on any pile are dimmed always, even during other players' turns |
| Sound effects | Web Audio API tones for card play, special play, turn start, win, lose; localStorage toggle |
| allowUndo actually gated | `structuredClone` snapshot now only runs when `allowUndo` is enabled in settings |
| drawOne O(1) | Replaced O(n) slice+splice with `Array.shift()` |
| Reaction memory leak fixed | `listJoinableGames` now clears `reactions` map when it reaps an orphaned room |
| holderName emitted on network | Card lookup result now includes holder's name when status is `in-hand` |
| rejoin Zod validation | `game:rejoin` handler now validates via `rejoinGamePayloadSchema` like all other events |
| Play Again (was backlog item "Replay") | Any player still at the table deals the next round at once with the same players and settings (`game:playAgain`); no opt-in prompt |
| Personal bests (was backlog item) | Profile page Statistics: streaks and records (fastest win, fewest cards left in a loss, and more), from this device's history for a guest or the account for a signed-in player (`packages/profile/src/stats.ts`) |
| Google sign-in, profiles, badges | Optional; see `docs/design/login-and-profiles.md` and `docs/design/profile-stats-achievements.md` |

---

## 🗂 Active Backlog

Items below are sequenced roughly in priority / dependency order.

### 1 — Progressive Web App (PWA)

Make the game installable on desktop and mobile.

- `manifest.json` with app name, icons, display: standalone
- Service worker for offline shell caching (game itself needs live connection)
- "Add to Home Screen" prompt on mobile

**Effort**: Small (configuration-heavy, low code)
**Status**: Maybe — low urgency. Playing over days with "your turn" notifications would need it; that was skipped on 21-Dec-2026.

### 2 — Six piles (3 up, 3 down)

A wider field of play for big tables. Liked on 21-Dec-2026 but held for later: it needs a new board layout (and the engine, robots, hints and the trained models all assume four piles).

**Effort**: Large
**Status**: Later

### 3 — Backward step of 5 or 20

A game setting for how far back a card may go (5, 10 or 20). Liked on 21-Dec-2026 but deferred: the trained robot and hint models only know a backward 10, so both would need retraining (`tools/training`). Retrain for wild cards at the same time.

**Effort**: Medium (game) plus a training run
**Status**: Later

---

## 🚫 Out of Scope / Declined

| Item | Reason |
|---|---|
| In-game chat | Removed — reactions serve the social layer; chat adds complexity |
| Leaderboards | Not planned — accounts exist now (optional Google sign-in), but results are private to each player |
| Custom card themes | Not planned — scope creep |
| "Please don't" (hold) mark | Declined 21-Dec-2026: redundant, since marking your preference on a pile already steers the table |
| Challenges (set deals with goals) | Declined 21-Dec-2026 |
| Robot personalities | Declined 21-Dec-2026 |
| Recent tablemates, spectator seats | Declined 21-Dec-2026 |
| Replay with hindsight (worst play, running win probability) | Declined 21-Dec-2026 |
| Rising tension (board and music build as the deck runs low) | Declined 21-Dec-2026; replaced by draw-pile notices at 10 cards left and at 0 (sprint plan) |
| Firebase | Fully removed. A Postgres database is now optional, for sign-in, results and saving games in progress |
| Firebase authentication | Removed with Firebase; replaced by optional Google sign-in |
| Peek at Hand (cheat) | Dropped, 23-Nov-2026. Hidden hands are the cooperative game's core tension, and a peek removes the problem the table is solving |

---

## 🧹 Known Tech Debt

### Code Review Findings (deferred)

These were identified in a Codex review and are valid but lower urgency than feature work:

**App.tsx decomposition** — `App.tsx` was ~2800 lines (about 1,700 now, December 2026, after components and hooks were extracted) mixing domain defaults, URL state sync, localStorage, socket wiring, polling, multiplayer handlers, and several inline components. Suggested split: `useMultiplayerSocket`, `useJoinableGamesPolling`, `usePersistedSettings`, `LobbyView`, `SettingsModal`, `CardLookupModal`. Dedicated refactor session needed.

**Server entrypoint decomposition** — `index.ts` handles CORS, logging, rate limiting, all socket event wiring, and lifecycle. `game-manager.ts` handles membership, kick/rejoin/leave, reactions, room reaping, and cheat lookup. Suggested split into `socket-handlers/`, `services/game-room-service.ts`, `services/presence-service.ts`, `services/rate-limit-service.ts`.

**Shared DTOs and defaults** — Done: `JoinableGameSummary` and default settings live in `packages/shared-types`, and `emptyPlayerStats()` in `packages/engine`.

**rejoinPlayer mutation inconsistency** — `rejoinPlayer()` mutates room state in place (player IDs, host ID, stats maps, NAS/reaction maps) while all other state transitions return new objects. Low blast radius now but a maintenance risk.

**Engine clone breadth** — `playCard`, `endTurn`, and `tradeCard` (was `useNasCheat`) do multiple array/object copies per move. Acceptable at current scale; revisit if profiling shows GC pressure with many concurrent games.

**Horizontal scalability** — All state is process-local (no Redis, no Socket.IO adapter). A single Node process can handle hundreds of concurrent games comfortably, but multi-instance deployment would require shared state and pub/sub adapter. Not needed now.

### Other
- The old `window is not defined` failure is gone: `App.test.tsx` passes. On Node 26 (December 2026) many client tests, including `App.multiplayer-ack.test.tsx`, fail with `Cannot read properties of undefined (reading 'clear')`, apparently localStorage in the test environment; needs investigation
- `tests/e2e` Playwright tests require `npx playwright install` before they can run

---

**Last updated**: 2026-12-21 (implemented items moved up, stale reasons corrected)
