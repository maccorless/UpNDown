Created: 13-Nov-2026 11:40 CST

# Design: Login, Profiles and Play History

Status: built (phases 1 to 6), except the Account page and `DELETE /api/me`. Sections 1 to 17 are the original design; sections 18 to 20 record what was built where it differs.

## 1. Goal

Let a player sign in with Google, or play as a guest. A signed-in player is remembered on that device, has a profile that stores their settings, and accumulates a full history of games and statistics. Guests behave exactly as today.

## 2. Decisions already made (Ken, 13-Nov-2026)

| Topic | Decision |
|-------|----------|
| Storage | Postgres through `DATABASE_URL`. Railway only. Skiff stays guest-only. |
| Login method | Server-side OAuth (authorization code flow) with our own sessions. No hosted auth vendor. |
| Providers | Google only, or guest. Facebook was dropped on 13-Nov-2026. |
| Guest history | Guests keep nothing. A new account starts with an empty history. |
| Privacy | Profile and stats are private to the owner. Other players see only the player name used in a game. |
| OAuth code | Hand-written authorization code flow with `fetch`. No OAuth library. Arctic was considered and rejected: it is deprecated as of July 2026 and marked unsupported on npm. |
| Old Railway address | GET page navigations to the `.up.railway.app` address redirect to `PUBLIC_BASE_URL` with a 302 (5.1). |
| Developer accounts | The project owner holds the Google developer account and publishes the privacy policy. |

## 3. Non-goals (v1)

- No email or password login. No other providers (Facebook, Apple, GitHub, Microsoft).
- No friends list, leaderboards, public profile pages or shared stats.
- No claiming a guest's earlier games.
- No history cap, and no record of whether a result came from the server or the browser.
- No optimistic settings versioning: settings are last write wins.
- No login on Skiff or on any host other than the canonical one (see 5.1).
- No changes to game rules, the engine, or how a game is played.

## 4. Current state that shapes the design

- Players are anonymous. `playerId` is the Socket.IO `socket.id`, which changes on every reconnect. A per-seat rejoin token maps a new socket onto an old seat (`game-manager.ts:130-170`).
- All games live in memory and a restart wipes them. There is no database and no HTTP API beyond `/health` and static files (`index.ts:177-188`).
- Solitaire runs entirely in the browser. The server never sees a solitaire game.
- The engine is pure and sets the final phase and `endedAtMs` (`transitions.ts:138-200`). Final statistics are already computed per player (`cardsPlayed`, `totalMovement`, `specialPlays`, `nasCheatsUsed`).
- Settings and player name are saved in the browser's localStorage today.
- The same Docker image runs on Railway and Skiff. Memory at idle is about 29 MB on Railway.

## 5. Architecture

```
Browser ──HTTPS──> Express (apps/server)
  |                  |-- /auth/:provider/start, /callback   (OAuth code flow)
  |                  |-- /api/auth/config, /api/me/*        (JSON, cookie session)
  |                  '-- Socket.IO (reads session cookie at handshake)
  |                          |
  |                  GameManager --(game ended, once)--> ProfileStore
  |                                                         |
  '-- remembers login: HttpOnly cookie              Postgres (Railway only)
```

### 5.1 One canonical host

OAuth redirect URIs must be registered per host, and a cookie is per host. Login works only on `PUBLIC_BASE_URL` (`https://upndown.cloud`). On any other host (the `.up.railway.app` address, localhost without config, Skiff) the server reports auth as disabled and the client hides the sign-in card. The game is unchanged there.

When `LEGACY_HOST` is set (it defaults to Railway's `RAILWAY_PUBLIC_DOMAIN` when that exists) and auth is enabled, a page navigation (a GET that accepts `text/html`) whose `Host` header exactly equals `LEGACY_HOST` is redirected with a 302 to `PUBLIC_BASE_URL` plus the original path and query, so invite links such as `/?game=ABC123` keep working and players land where login exists. The target is built by string concatenation, never by resolving the request path as a URL, and a path that does not start with a single `/` is refused. The response carries `Cache-Control: no-store` and `Vary: Host, Accept`, so a wrong rule or a wrong `PUBLIC_BASE_URL` is never pinned in a browser (a 301 would be cached indefinitely); it can be raised to a 301 once the canonical host has proven stable. The middleware is mounted before `express.static` and the single-page fallback. `/health`, API calls and sockets are never redirected, and with `LEGACY_HOST` unset nothing is redirected, which is how Skiff behaves.

### 5.2 Feature switch

Auth is enabled only when all of these are set: `DATABASE_URL`, `PUBLIC_BASE_URL`, `AUTH_STATE_SECRET`, and the Google client id and secret. If the database is unreachable at startup or later, auth reports disabled and everyone plays as a guest. The game never depends on the database.

### 5.3 New code, kept out of `App.tsx` and `index.ts`

Server (`apps/server/src/`):
- `auth/providers.ts`: a `Provider` interface (`startUrl`, `exchangeCode`, `fetchProfile`) with a Google implementation written directly against Google's documented endpoints with `fetch` and Node's `crypto` (about 100 lines, no OAuth library). Every provider request has a timeout (10 seconds), so a slow provider cannot hold a callback open. The MIT example code in the `/code` folder of the Arctic repository is a reference for the PKCE and token-exchange details, not a dependency. A fake provider for tests lives under `test/` and is injected by tests only: no environment flag or missing-credentials fallback can register it in the running server, it is never listed by `/api/auth/config`, and a test asserts both.
- `auth/sessions.ts`: create, look up, extend, revoke.
- `auth/routes.ts`: Express router for `/auth/*` and `/api/*`.
- `profile/store.ts`: `ProfileStore` interface. `PgProfileStore`, `MemoryProfileStore` (tests) and `NullProfileStore` (auth off).
- `profile/stats.ts`: SQL for aggregates.
- `db/migrate.ts` and `migrations/*.sql`.

Shared (`packages/shared-types`): DTOs and Zod schemas for `Profile`, `StoredSettings`, `StatsSummary`, `GameResultRow`.

Client (`apps/client/src/auth/`): `useAuth.ts`, `SignInCard.tsx`, `ProfileMenu.tsx`, `ProfileStats.tsx`, `AccountView.tsx`.

### 5.4 Prerequisites in the existing code

- Local development: the client runs on `:5173` and the server on `:3001`, and Vite has no proxy today. Add a Vite dev proxy for `/auth` and `/api` to `:3001` and run local login with `PUBLIC_BASE_URL=http://localhost:5173`. Cookies are shared across ports on `localhost`, so the websocket to `:3001` still receives the session cookie.
- Rate limiting: the existing helpers (`clientIpOf`, `passesRateLimit` in `index.ts`) take a Socket. HTTP routes need an equivalent that takes a request and applies `trustedProxyHops` to `X-Forwarded-For`. Verify the hop count on the `upndown.cloud` route on Railway before relying on it.
- Migrations are expand then contract: each release must work against the schema left by the previous release, because the old container keeps serving during a Railway redeploy. A column or table is removed only in a later release.

## 6. Login flow

### 6.1 Sign in

1. Client calls `GET /api/auth/config`. If `enabled` is false, show today's landing page and stop.
2. The existing landing controls (create, join, solitaire) stay exactly where they are and work as a guest with no extra tap. When auth is enabled and nobody is signed in, a compact card above them offers "Continue with Google" and a quiet line saying why: "Optional. Keeps your name and settings on every device." There is no separate "Play as guest" button, so the guest path is never lengthened. A signed-in player sees "Signed in as <name>" in place of the card.
3. A provider button navigates to `GET /auth/:provider/start?return=/path`.
4. The server creates `state` and a PKCE verifier, stores them in a signed, HttpOnly, SameSite=Lax cookie `oauth_state` valid 10 minutes, and redirects to the provider. `return` is parsed with `new URL(return, PUBLIC_BASE_URL)` and accepted only when the resulting origin equals `PUBLIC_BASE_URL`, the raw value contains no backslash or control character, and it does not start with `//`. Anything else becomes `/`.
5. The provider redirects to `/auth/:provider/callback?code&state`. The server checks the cookie, state and verifier, exchanges the code, then fetches the Google user id and name.
6. Find `identities(provider, provider_user_id)`. If missing, create a user (with empty settings) and the identity in one transaction.
7. Create a session, set the cookie, clear `oauth_state`, redirect to `return`.
8. Provider tokens are used once and discarded. They are never stored.
9. A signed-in player whose settings document has no `playerName` sees the "Your name in games" step, drawn on top of the page the redirect returned to, so an invite link keeps its join context. It appears on every load until a name is saved. The field is prefilled with the name from the landing page if there is one, otherwise the Google name, and says that other players will see it. It has Continue and Skip: Continue saves, Skip saves nothing and the step returns on the next load. The name passes the existing `playerName` rule (trimmed, 1 to 32 characters) with control and bidirectional characters stripped as for guest names; if Google gives no name the field is empty with placeholder text, and an empty value cannot be saved. On a phone it is a full-screen view with one field and two buttons. This step ships with settings sync (phase 3), which provides the storage it writes to. Before then a new account plays with the landing name field.

Scope: `openid profile`. No email is requested, so none is stored.

### 6.2 Remembered on this device

- Cookie `__Host-upndown_session` in production (`Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`). Plain `upndown_session` in local development over http.
- The value is 32 random bytes, base64url. The database stores only its SHA-256.
- Lifetime 90 days, extended on use when more than 24 hours old, with an absolute cap of 365 days.
- On load the client calls `GET /api/me`. A valid session returns the profile and the client shows "Signed in as ..." with no click needed.
- Being a guest sets nothing. A guest who reloads is still a guest.
- Sign out revokes the session row and clears the cookie. Signing out on one device does not affect others.

### 6.3 Sockets

At the Socket.IO handshake the server reads the session cookie and sets `socket.data.userId` and `socket.data.sessionId` (or neither). `playerId` stays `socket.id`. The user id is never sent to other clients.

Sign in and sign out are offered only while the player is not seated in a lobby or game. Sign-in is a full-page redirect, so it returns on a fresh socket; the client never calls `disconnect().connect()` to apply a login, because a disconnect in a lobby removes the player from the room. Sign out revokes the session and the server clears `userId` and `sessionId` from every socket holding that session. Deleting an account closes that user's sockets. Neither can happen to a seated player through the UI, and the server clears the fields anyway so a stale socket cannot credit the wrong account.

On rejoin the seat keeps the user it was recorded with, except that a seat recorded with no user takes the rejoining socket's user. A rejoining socket with a different user, or none, is still seated by its rejoin token, and results credit the seat's recorded user. This is the same rule as 9.1.

## 7. Data model (Postgres)

```sql
users(
  id uuid primary key default gen_random_uuid(),
  settings jsonb not null default '{}',
  created_at timestamptz not null default now()
);

identities(
  provider text not null check (provider = 'google'),
  provider_user_id text not null,
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (provider, provider_user_id)
);

sessions(
  token_hash bytea primary key,
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index on sessions(user_id);
create index on sessions(expires_at);

game_results(
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  game_id text not null,            -- a per-run id (see 9.1), never the room code
  mode text not null check (mode in ('solitaire','multiplayer')),
  outcome text not null check (outcome in ('won','lost','abandoned')),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  duration_ms int not null,
  turns int not null,
  player_count int not null,
  cards_total int not null,
  cards_left int not null,
  my_cards_played int not null,
  my_total_movement int not null,
  my_special_plays int not null,
  my_nas_cheats int not null,
  hand_size int not null,
  min_cards_per_turn int not null,
  max_card int not null,
  settings jsonb not null,
  unique (user_id, game_id)
);
create index on game_results(user_id, ended_at desc);
```

Deleting a user cascades to everything. There is no soft delete.

Co-players are not stored (privacy decision): only `player_count`. The row records the team outcome and this user's own contribution.

## 8. Profile and settings

`users.settings` holds `{ playerName, solitaire, multiplayer, enableSounds }`, validated with the existing `gameSettingsSchema`. (As built the document has more fields: see section 20.)

- On login the client fetches settings. "The server has settings" means the stored document contains more than `playerName`. If it does, it replaces the local copy. If it does not, the client uploads the local settings merged with the player's `playerName` in a single `PUT /api/me/settings`. At first sign-in the name step (6.1, step 9) runs first and its confirmed name wins: the prefill uses the local landing name when one exists, otherwise the Google name.
- On change, the client sends the whole document with `PUT /api/me/settings`. The last write wins; two devices changing settings at once is rare, harmless and visible to the owner.
- Signed-out play keeps using localStorage exactly as now.
- The saved player name is `playerName` inside the settings document, set at first sign-in (6.1) and editable in the Settings dialog. The landing name field is prefilled from it; editing the field changes only that game.

## 9. Recording results and statistics

### 9.1 Multiplayer (server-authoritative)

A room code is not a game: the host can return a finished room to the lobby and start again under the same code, and a code can be reused after a room is reaped. So each start generates a fresh `runId` (a UUID) that is stored on the room and replaced on every return to the lobby. `runId` is what `game_results.game_id` holds for server-recorded rows, and the room code is never used for idempotency.

The room remembers `userIdByPlayerId` at join time and updates it on rejoin only when the rejoining socket's user matches or the seat had no user. `room.gameState` is assigned in several `GameManager` methods, but only the engine's `playCard` and `endTurn` (and `nasCheat`, if it can end a game) can produce `won` or `lost`. Those methods compare the previous and next phase and call `onGameEnded(room)` only on a `playing` to `won` or `lost` transition, so a rejoin or kick that re-assigns an already finished state cannot fire it again. The hook builds one row per seated player with a user id and passes them to `ProfileStore.recordResults`, which writes immediately. A failed write is logged once and dropped: there is no retry loop and no queue. `unique(user_id, game_id)` plus `ON CONFLICT DO NOTHING` makes it idempotent.

`recordResults` inserts one row at a time. A foreign-key failure means the user deleted their account after joining; it is permanent, so that row is logged and skipped, never retried, and never fails the other players' rows.

`ProfileStore` tracks in-flight writes, and the existing shutdown path waits for them for up to 5 seconds before the process exits. Results of games that end inside the shutdown window are best effort.

Recorded as `abandoned` through `onGameAbandoned`, which has exactly one trigger: the host calls `endGame` while the room phase is `playing`. This is the only way to leave a started game in v1, because `leaveGame` throws "Leaving during active game is not supported in v1" and `removeDisconnectedPlayer` skips rooms that are playing, so a player whose connection drops keeps their seat and nothing is recorded. Only the host who ended the game gets an `abandoned` row, because only the host chose to stop. The other players get no row: the game was cooperative, they did not quit, and nothing in their history changes. The row is built from the state before `endGame` resets the room (duration, cards played so far and cards left, the `runId`), then the room returns to the lobby with a new `runId`. `endGame` called on a finished room (`won` or `lost`), and any `leaveGame` after the game finished, record nothing, because the result is already recorded.

A kick in a game being played also records an `abandoned` row, for the kicked player's account only (built from the state before the kick); the host who kicks gets nothing, and the others get the team result when the game ends. This was decided 14-Nov-2026: the kicked player did not finish the game. A kick in a lobby records nothing.

Not recorded: a game abandoned by everyone and reaped, a game where every player drops and the room is reaped, and a lobby that never started.

### 9.2 Solitaire (plays with no server; a signed-in player's finished game is saved)

Decided by the project owner on 14-Nov-2026. Solitaire runs entirely in the browser and must work with no connection, which also suits a native iOS app later. The server is involved in only two ways: signing in, and, for a signed-in player, saving the result when a game finishes.

**Save point on the device (local only).** A game in progress is saved in the browser's local storage under `upndown.solitaire.save.v1.<runId>` (one key per game, so tabs never overwrite each other), so the player can come back and pick up where they left off. It never goes to the server and does not follow an account to another device.

- Written after every change once at least one card has been played (an untouched deal is not kept, and undoing back to the start forgets the save). It holds the current game, the last 30 undo steps, the time saved and the game's id.
- Removed when the game is won or lost, when the player presses End Game, or when the player discards it. A new game no longer replaces it (changed 16-Nov-2026). At most 5 are kept (the oldest others go first) and none for over 30 days. A save from before per-game keys moves to one on the first listing.
- "Solitaire" always starts a new game. The landing lists each saved game no other tab has open, with the cards left and how long ago it was saved, and Continue / Discard (Discard asks first). A page load never touches a save.
- Resuming restores the same hand and piles, undo still works, and the time away is not counted as time played.
- A save is checked before it is trusted (`gameStateSchema`, then: a live, one-player, in-range game with no repeated cards). Anything else is discarded.

**Result at the end (signed in only).** When a game is won or lost and the player is signed in, the browser posts the result once to `POST /api/me/solitaire-results`; nobody else's result is sent (since 1.99 the browser also reports, without who, that a game was started, won or lost: `POST /api/play-count`). A game ended early with End Game is not a result and is never sent, and solitaire has no `abandoned` rows.

- The id of the game is created when it starts and kept in the save, so a retry, or a game finished after a reload, is the same game: `unique(user_id, game_id)` with `ON CONFLICT DO NOTHING` makes a repeat harmless.
- The body is `solitaireResultPayloadSchema` (shared): outcome won or lost; cards played plus cards left at most the deck; special plays at most plays; a win leaves no cards and a loss leaves some; end after start; at most 24 days of play (the stored length is a 32-bit number of milliseconds, 24.8 days; the browser reports at most 24, so a tab left open for weeks still saves); the deck size must match the settings. A body over 4 KB is refused (413).
- The browser's clock says when the game ended. The server accepts up to 5 minutes in the future and up to 400 days in the past (a game finished offline may be sent later) and refuses the rest. Playing time is what is stored, so a game left for a week still reports only the time spent playing.
- Session, JSON content type and canonical Origin are required; 30 saves a minute per user, and at most 5,000 solitaire results per account (a further save answers 409 "history full"), because every row is kept for good and nothing else bounds a script that mints game ids.
- The end-of-game screen shows "Saving...", "Saved to your history." or, if it could not be sent, "Could not save this game to your history." with Try again, which resends the same game. A guest sees nothing about it.
- There is no offline queue. If a signed-in player finishes a game with no connection they get the message and can retry once back online, as long as the page is still open. A queue would need each queued result tied to the account it belongs to, which the browser does not know; it is the natural next step for the native app.

### 9.3 Statistics shown

All computed by SQL over `game_results` for one user, never stored as counters.

- Totals: games, wins, losses, abandoned, win rate, cards played, backward 10s, net movement, average movement per card, time played. Win rate is wins divided by wins plus losses; abandoned games are listed and counted but excluded from it.
- Streaks: current and best win streak, computed over all of a user's rows ordered by `(ended_at, id)`: a win extends the streak, a loss or an abandoned game resets it. Quitting is not winning, but an abandoned game is not counted as a loss in the win rate.
- Bests: fastest win, fewest cards left in a loss, most backward 10s in one game. Abandoned rows are excluded from bests, but their partial cards played, backward 10s, movement and time are counted in the totals.
- Breakdowns: by mode, by player count, by difficulty (`hand_size`, `min_cards_per_turn`, `max_card`).
- Trend: win or loss for the last 20 games as a small inline chart.
- History: paginated list, newest first, with the settings snapshot.

### 9.4 Account linking

With Google as the only sign-in method there is nothing to link. If another provider is added later, matching by email must not be used to merge accounts, because an unverified email would allow account takeover; an explicit "link another sign-in" flow would be needed.

## 10. HTTP API

| Method and path | Purpose |
|-----------------|---------|
| `GET /api/auth/config` | `{ enabled, providers }`. Public. |
| `GET /auth/:provider/start` | Begin OAuth. |
| `GET /auth/:provider/callback` | Finish OAuth, set session. |
| `POST /api/auth/logout` | Revoke this session. |
| `GET /api/me` | Profile and settings. 401 if none. |
| `PUT /api/me/settings` | Replace settings (last write wins). |
| `GET /api/me/stats` | Aggregates. |
| `GET /api/me/games?cursor=` | History page. |
| `POST /api/me/solitaire-results` | Record a solitaire game. |
| `DELETE /api/me` | Delete the account and all data. |

State-changing routes require `Content-Type: application/json`, an `Origin` that equals `PUBLIC_BASE_URL`, and the session cookie. All routes are rate limited per IP and per user, using a request-based limiter (5.4). `express.json` gets a small body limit.

## 11. Client UI

- Landing: three states. Signed in: "Signed in as <name>" in place of the card. Guest with auth enabled: the inline sign-in card above the unchanged controls (6.1). Auth disabled: exactly today's screen. Until `/api/auth/config` and `/api/me` have both answered, show no card at all, so a returning signed-in player never sees login buttons flash. The button follows Google's sign-in branding rules.
- Header: when signed in, a profile menu with name, Statistics, Account, Sign out. While seated in a lobby or game, Account and Sign out stay in the menu but are marked `aria-disabled="true"` (they remain focusable and do nothing when activated), with a visible hint inside the menu, "Leave the game to sign out or manage your account", linked to both items with `aria-describedby`, so it is reachable on touch and by keyboard. A guest sees the landing card instead of a header link.
- Statistics and Account open as full-screen views with a visible Back control that returns to the screen the user came from, opened and closed the way the Settings dialog is.
- Profile statistics page: tiles, streaks, breakdown table, trend, history list. Light and dark themes, phone layout, keyboard and screen reader support as the rest of the app. States: empty (one message with a prompt to play, no tiles, because a new account has no history), loading placeholder, error with a Retry button, and a "Load more" button for history. The trend is a labelled list or an `aria-label` with W, L and A letters in addition to colour. Below phone width the breakdown table collapses to stacked rows.
- Account page: "Delete my account" with a confirmation dialog. The player name is edited in the Settings dialog with the other saved settings.
- The end-of-game screen shows nothing extra for a signed-in multiplayer player, because the write is not confirmed to the client. In solitaire a signed-in player sees "Saved to your history." or a retry (see 9.2); a guest sees nothing, and the "Sign in to keep future games" nudge was dropped.
- Sign-in problems appear as an inline message with `role="alert"` above the sign-in card, with distinct copy: "Sign-in cancelled. You can try again, or just play as a guest." and "Sign-in did not work. Try again, or just play as a guest." The callback redirects with `?login=cancelled` (the provider returned access denied) or `?login=failed`; the client shows the message once and removes the parameter from the address.
- Static pages for the privacy policy, which includes how to delete an account, in `apps/client/public/` like `how-to-play.html`.

## 12. Security and privacy

- OAuth: authorization code flow, `state`, PKCE, exact redirect URI match, relative-only `return`, tokens discarded.
- Sessions: random 256-bit token, only its hash stored, HttpOnly, Secure, SameSite=Lax, revocable.
- CSRF: SameSite=Lax, JSON-only, Origin check on every state-changing route.
- No user id, email or provider id ever reaches other players. Only the player name used in a game does.
- Data held: provider id, settings (including the player name the player confirmed), game rows. Nothing else.
- Compliance work the code cannot do: the Google consent screen set to production, and a published privacy policy written and approved by the project owner.
- Logs never include cookies, tokens, codes or provider ids.

## 13. Failure modes

| Failure | Behaviour |
|---------|-----------|
| Database down at start | Auth disabled, guest play only. |
| Database down mid-game | Game continues. A failed result write is logged once and dropped. |
| Redeploy while a game ends | Pending result writes get up to 5 seconds at shutdown; results inside that window are best effort. |
| Provider outage or user cancels | The callback redirects to `/?login=cancelled` or `/?login=failed`; the client shows the inline message from section 11 above the card, and the game below stays usable as a guest. |
| Session expired or revoked | Treated as guest. The client shows the sign-in card. |
| Two containers during a redeploy | Migrations run under `pg_advisory_lock` and are expand then contract (5.4), so the old container keeps working against the new schema. Sessions are in the database, so either container serves the same user. |

## 14. Configuration

New variables: `DATABASE_URL`, `PUBLIC_BASE_URL`, `AUTH_STATE_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and optionally `LEGACY_HOST`. All optional; absent means auth off or no redirect. `ALLOWED_ORIGINS` is unchanged. The pool is capped at 3 connections. Expected extra memory in the app is small; the Postgres service adds its own memory cost on Railway.

## 15. Testing

- Unit: two consecutive finished games in one room produce two rows per player, and a retried write of the same game produces one. Stats SQL fixtures for a win, win, abandoned, win sequence and for rows with equal `ended_at`. Session lifecycle, `return` path validation (including `/\evil.com`, `//evil.com` and `/%5Cevil.com`), deleting one user between join and game end still records everyone else, the fake provider is never registered or listed in production, state and PKCE checks, result row building, idempotent recording, stats SQL against fixtures.
- Provider fakes: a fake `Provider` drives the callback route without the network.
- Integration: a real Postgres in CI (GitHub Actions service container) for migrations, constraints and stats queries.
- Socket: authenticated and guest handshakes, rejoin keeps the same user, results recorded once.
- Client: sign-in card states (disabled, loading, enabled, cancelled, failed), profile menu, stats page empty, loading, error and filled, seated menu with Sign out disabled, axe checks in light and dark.
- E2E: guest flow unchanged with auth off (existing smoke tests). Signed-in flow against the fake provider.

## 16. Delivery in phases

1. Foundations: migrations, pool, `ProfileStore`, config and the auth-disabled path. No visible change.
2. Sessions and Google login, profile menu, sign out. New accounts are created with empty settings and play with the landing name field.
3. Settings sync, including `PUT /api/me/settings`, `playerName` and the "Your name in games" step.
4. Multiplayer result recording, including the host-ended `abandoned` row.
5. Solitaire: save and resume on the device, and saving a signed-in player's finished game (see 9.2).
6. Statistics page, account page, and `DELETE /api/me` with its confirmation dialog.

Each phase ships behind the auth switch and leaves guest play untouched.

## 17. Open questions

None blocking. Decided on 13-Nov-2026: Google is the only provider, the old Railway address redirects (5.1), OAuth is hand-written (5.3), the project owner holds the Google developer account, a host-ended game records an `abandoned` row for the host only, and solitaire records no quits. The privacy policy text, including how to delete an account, has to be written and approved by the project owner before the Google consent screen goes to production.

## 18. Implementation notes

Phase 1 (89eb8d0) and phase 2 changed or found the following. The sections above describe intent; where they differ, this section is what was built.

- **No Google name is stored.** Section 6.1 step 9 prefills the name step from "the Google name", but section 7 has no column for it and the privacy page promises only the confirmed player name. Phase 2 therefore shows "Signed in" (and the name once `playerName` exists). Phase 3 must choose: hand the Google name to the browser once in the callback response without storing it, or accept an empty prefill.
- **`RAILWAY_PUBLIC_DOMAIN` is the canonical domain here.** Section 5.1 assumed it defaults to the old `.up.railway.app` address. On this project it is `upndown.cloud`, so the redirect is a no-op until `LEGACY_HOST` is set. The redirect refuses to send a host to itself.
- **Hop count.** With `DEPLOY_TARGET=railway` (1 hop) the logged client address is an intermediary, not the player (see `DEPLOYMENT.md`). Section 5.4 asked for this check.
- **Pool deadlock found by test.** The first version of `findOrCreateUser` asked the pool for a second connection while holding one when two sign-ins for one new account raced. With the pool capped at 3 that hangs. It now re-reads on the connection it holds, and `test/profile-store.contract.test.ts` fails on the old shape.
- **Provider calls use the discovery document**, not a library: `openid profile`, PKCE `S256`, `client_secret_post`, userinfo for `sub` and `name`.
- **Sign-in and sign-out locks** use `mode === 'solitaire' || seated in multiplayer`. Below 361px wide the profile menu is hidden while locked because the header cannot hold it.

Phase 3 (project owner decisions, 14-Nov-2026):

- **First-sign-in name prompt (reinstated).** Every account has a name from its first `/api/me`, a random mash-up of a US president's first and last name ("Donald Washington"), but `users.name_confirmed` stays false until the player types a name or accepts the suggestion (`PUT /api/me/name`, or a settings save that changes the name). `/api/me` returns `nameConfirmed`; while it is false the client shows a dialog with the owner's wording, "Input your player name or accept a random one", which cannot be dismissed the first time. Accounts that existed before the column are asked once. The Google name is never read or stored, which closes the question above. Guests get a generated name too, kept in `localStorage`.
- **Where the name is shown.** The account and the landing field keep the full name. When a name enters a game the server shortens an exact mash-up to first name and last initial ("Donald W"), so every screen shows the short form without client changes. A typed name is never shortened.
- **Collisions** are decided on the short form, ignoring case: the next player to join with a name already in the game becomes `Name-1`, then `Name-2` (`GameManager.joinGame`, `uniqueInGameName`). Different people can shorten the same way (Washington and Wilson), which is why the comparison is on what players see.
- **Editing.** The landing field is the one place to edit the name (no Settings-dialog field, unlike section 8). While signed in, edits are saved to the account; section 8's "editing the field changes only that game" was dropped.
- **`PUT /api/me/settings`** replaces the whole document, keeps the stored name when the body has none, and is limited per user (30 a minute) on top of the per-IP limit.
- **Invite links.** Auto-join now needs a name the player chose: one they edited, used to host or join, or saved before generated names existed (`player-name-confirmed.ts`). A first-time visitor sees the join screen with the generated name filled in and joins with one tap. Touching the name field also stops auto-join for that visit; before, the first typed letter joined the game as that letter.
- **Landing redesign.** The landing moved into `Landing.tsx` (and the name dialog into `auth/NamePrompt.tsx`), so `App.tsx` no longer carries it. The sign-in card now sits under the two mode cards as an account strip, so the guest path is still one tap and still not lengthened.

Phase 4 (multiplayer results) changed or found the following:

- **A game can end in more places than section 9.1 lists.** `createStartedGameState` runs the win and loss checks while it deals, and `useNasCheat` evaluates both too, so a game can be over the moment it starts, or be ended by a Nas cheat. Instead of hooking `playCard` and `endTurn`, one guard (`GameManager.recordIfFinished`) runs after every assignment that can finish a game and fires only when a state that was not finished becomes finished. With default piles an immediate loss at start cannot happen (every card can be played on an ascending or a descending pile), but the guard does not depend on that.
- **Run id.** A run id is created in `startGame` and cleared when the host returns the room to the lobby, so each start is its own game. The room code is never a key.
- **Which account gets credit.** The room remembers the account at the moment a player sits down (create, join). A rejoin keeps the seat's account; only a seat taken as a guest adopts the account of a signed-in rejoiner. Leaving or being kicked forgets the seat. Signing out afterwards does not change whose game it was.
- **Writes.** `recordResults` writes one row at a time with `on conflict (user_id, game_id) do nothing`. It reports `inserted`, `duplicate`, `user_missing` (the account was deleted after joining) or `failed` per row, so one bad row never costs the others theirs. A failure is logged once with the database error code only, because a database message can carry the values being written. Nothing is retried or queued.
- **Shutdown.** `AuthRuntime.stop()` waits up to 5 seconds for writes in flight, including games that end while it waits, and then lets go of the database. A database that never answers cannot hold a redeploy.
- **Privacy page.** It now says a quit (host ends a live game) is recorded, and that solitaire is not recorded yet.

Review follow-ups (15-Nov-2026), changed or found by an independent security and quality review:

- **Lobby list no longer deletes games.** Listing joinable games only reads. It used to delete any room with nobody connected, including a started game whose players had all dropped at once. Only the timed reaper deletes (5 minutes for a lobby, 30 for a game, from the last activity).
- **Client address.** `apps/server/src/client-ip.ts` is the one function for sockets and web routes. When the forwarded chain is shorter than `TRUSTED_PROXY_HOPS` it uses the connection itself, never the leftmost entry (which a client writes).
- **Handshake.** The session lookup for a socket gives up after 1.5 seconds and treats the visitor as a guest, so a stuck database cannot hold connections. Solitaire opens no socket at all.
- **Names.** The name a player takes into a game (create and join) is cleaned of control and bidirectional characters, like an account name.
- **Responses.** Every response carries `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and a referrer policy, and the framework is not advertised. An unknown `/api` or `/auth` path is a JSON 404, not the client page. There is no Content-Security-Policy yet.
- **Sockets.** Messages are limited to 16 KB. A page from another origin is refused on the websocket upgrade by the `cors` option, which the test suite pins.
- **Logs.** A card lookup logs that it happened, not the card or its result.
- **Container.** `.dockerignore` excludes the Google client secret files.
- **One game per connection.** `GameManager.seatedGameOf` finds a connection's room. Creating or joining while seated in a lobby or a finished game leaves that seat first (the old room's remaining players are updated); while seated in a game in progress it is refused. At most 500 rooms exist at once, and the lobby list returns the 50 newest. A per-address room cap was deliberately not added: with the current proxy count every visitor shares a few Cloudflare addresses, so it would cap the whole site.
- **Dropped connections in a live game.** `GameManager.markDisconnected` notes when a seat in a game being played lost its connection (`room.disconnectedAtMs`; a rejoin, kick or leave clears it). `reconnectionFor(gameId, viewerId, nowMs)` builds the per-viewer `ReconnectionView` that `toPlayerView` adds to the state sent: everyone but the dropped player sees who is gone after 10 s (`noticeMs`), `canKick` goes to the host only after 90 s (`kickMs`), and `canTakeOver` goes only to the next connected player after the host in seat order, when the host has been gone 90 s. The view is never stored. `index.ts` sends a fresh view to the room at each threshold with a timer per drop (a timer firing after the player came back sends a harmless update); `createRealtimeServer` takes the two times as a third argument so tests use short ones. `kickPlayer` enforces the same rules on the server, so a client cannot kick early. After a kick the engine's `settleAfterRemoval` tops up hands when `autoRefillHand` is on and re-checks win and loss, with a guard that an empty hand while the draw pile still has cards is not a win.
- **Privacy page, 15-Nov-2026.** The application no longer logs or stores the client IP (the address is used in memory for rate limits only), and the page says so; it names Railway and Cloudflare as the parties that may record request details. It also states retention: profile, settings and game history stay until deletion is requested; a session lasts up to a year (90 days sliding, 365 absolute). A removal from a game in progress also records an abandoned row, and the page says so.
- **Coming back after a closed browser (16-Nov-2026).** Guests: while a game is `playing` the client writes `{gameId, playerId, rejoinToken, savedAtMs}` to local storage (`saved-seat.ts`, one key `upndown.seat.<seatKey>` per seat, rewritten after every rejoin because both the id and the token change, cleared on any non-playing state, kick, or refused rejoin, ignored after 2 hours; since 21-Dec-2026 a week, for guests too, matching the server's single 7-day limit). The landing shows a "Rejoin game ABC123" button for each saved seat no other tab holds (read when the landing is shown, never on its own); clicking it sets the refs the reconnect path already uses and enters multiplayer, so the existing `game:rejoin` on connect does the rest. Nothing resumes without the click. Signed in: `game:rejoinMine` (no payload) finds a seat in a `playing` room whose `userIdByPlayerId` entry is the socket's account (`GameManager.rejoinByAccount`); the session is the proof, as the token is for a guest. The client sends it on connect only when it holds no seat in memory, so solitaire still makes no server call and a signed-in player gets back by opening Multiplayer. Every refusal from the manager is answered `gone: true` (missing room, missing seat and wrong token stay indistinguishable); a rate-limit refusal omits it. Known limit: a seat taken as a guest cannot be found by account.
- **Several tabs in one browser (16-Nov-2026).** A tab is treated like a separate browser. Nothing is shared except what is left behind: solitaire saves and multiplayer seats each have their own local-storage key, and a tab that is using one holds a Web Lock on it (`solitaire:<runId>`, `seat:<seatKey>`, in `claims.ts`; the browser drops the lock when the tab closes or crashes). The landing lists the saved items whose lock is free (`useUnclaimed`, rechecked on focus, visibility and storage events), and the click re-checks the lock, so two tabs never take the same game. Without Web Locks nothing is claimed and a tab may be offered a game another tab has open. Same-account rejoin by account (`game:rejoinMine`) still picks the first held seat, so with two live games on one account it can pick the wrong one; a list of held seats to choose from was not built.
- **One seat per account per game (16-Nov-2026).** `GameManager.joinGame` refuses an account that already holds a seat in the room (`accountHoldsSeat`), and a guest seat rejoining signed in does not adopt an account that already sits there. Different accounts are different players, so two tabs signed in as two people work; the same account in two tabs cannot sit twice, which also means `game:rejoinMine` has at most one seat per game to find.
- **Saved games (C1, 16-Nov-2026).** `apps/server/src/live/`: `GameStore` (`PgGameStore` and `MemoryGameStore`), `AdvisoryLock` and `LivePersistence`. Migration 004 adds `live_games`. A sweep every 2 seconds writes any game being played whose saved text differs from what was last written (so two changes in one millisecond are both caught) and removes saved games that no longer exist. Writes are one at a time and read the room when their turn comes, so a game deleted while a write waited is never revived. Each write carries a version and the store refuses one that is not higher, so a process that lost its place cannot overwrite a newer state. The writer holds a session-level Postgres advisory lock on its own dedicated connection (key 7_265_002, not the migration key), polled with `pg_try_advisory_lock`; a dying connection tells the process, which stops writing and waits again. While it waits (the old container holds the lock during a Railway deploy, which starts the new deployment first) it serves play from memory and saves everything once it has the lock. Rejoin tokens are held as sha256 hashes (plain text only in memory long enough to hand to the client); a reseat is flushed before the new token is acknowledged. After a restart every loaded seat is a dropped connection. `AuthRuntime` now retries a database that was down at boot, reports `storageStatus()` (`none`, `ok`, `down`) on `/api/auth/config`, and treats failing saves as `down`. Not built: a pause or end for robot-only tables (robots do not exist yet), and per-process write fencing beyond the version check.
- **Hints (D1, 16-Nov-2026).** `packages/engine/src/strategy.ts`: `observe(state, playerId)` builds an `Observation` (own hand, pile tops, draw pile size, other hands' sizes, the turn's minimum, whether skip and trade are allowed); `rankPlays`, `chooseAction` read nothing else, so a client holding placeholder cards and the server holding the real ones give the same advice (a test blanks every hidden card and compares). Scoring weighs the size of the move, a backward 10, cards a play would jump over or strand, and a short look ahead through the hand (future draws are unknown, so none are counted); the numbers are one table (`DEFAULT_WEIGHTS`) so a search can tune them. `simulate.ts` plays whole games in process from a seed (`playGame`, `playMany`) and the tests hold floors on win rate so the strategy cannot quietly get worse. Hints are a cheat with the usual off, once or unlimited limit; the server counts them (`game:hint`, own turn only), solitaire counts them locally. Measured 16-Nov-2026 (150 to 400 games): easy solitaire about 99% won, default solitaire about 1%, a four-player table about 20% won with about 4 cards left on average.
- **Robots (D2, 16-Nov-2026).** `Player.robot` marks a seat the server plays (id `bot-<8 chars>`, no token, no account). `GameManager.addRobot` / `removeRobot` (lobby, host only; robots count in `maxPlayersFor`), `robotToAct` (the robot whose turn it is, only while a person is connected, with a key naming the run, the turn and how far into it), `robotStep(gameId, key)` (one `chooseAction` from `observe`, applied through `playCard` / `endTurn` / `skip` / `trade`, so every rule check is shared; a stale key does nothing) and `abandonIfOnlyRobotsRemain`. `index.ts` plans a step a moment ahead from `broadcastState` (so each step plans the next), clears reactions when a robot ends its turn, and announces a robot's skip or trade like anyone's. Host succession, `nextAvailablePlayerId`, `leaveGame` and `kickPlayer` skip or refuse robots; `importRoom` never marks a robot as away. A game with robots and no connected person ends after the kick time, measured from the last person's disconnect (from the load, after a restart), so a person who closed their browser has 90 seconds to come back; a game with no robots is untouched by this and stays recoverable for 24 hours.
- **Joining a game in progress (E1, 16-Nov-2026).** `GameManager.createInvite` / `requestJoin` / `resolveJoin` / `dropJoinRequest` / `dropJoinRequestsOf`, and the engine's `admitPlayer`. Invitations are random 192-bit tokens held as sha256 hashes in the room (never saved: after a restart the host makes a new one), each single use and expiring after 30 minutes. A request is held in the room, names no seat and takes nothing until the host answers; `index.ts` pushes `game:joinRequest` to the host, expires an unanswered request after 2 minutes and tells both sides, and drops a request whose person disconnects. The answer re-checks everything (the call can come long after the request), deals from the bottom of the draw pile (refills come off the top, so the active player's next draws are undisturbed), refuses when the result is no longer `playing` (defensive: the loss rule looks at the hand, so dealing cannot normally cause it), flushes the new seat's credential to the database before the person is given it, clears the undo stack, and carries over the single-use cheats an account spent before it was removed (`departedCheats`). Deviation from the plan: there is no separate `allowLateJoin` setting. The host making an invitation is the opt-in, which is less to configure and cannot be left on by accident.
- **Learning runs (D3, 16-Nov-2026).** `packages/engine/tools/sim.ts`, run with `npm run sim --workspace @upndown/engine -- play|train|report`. Local only: it is not part of the server or client, uses no player data and makes no network call. `playGame` / `playMany` (`src/simulate.ts`) play whole games in process from a seed. `train` is hill climbing over the strategy weights: each round nudges the best weights several ways on the same games, and the best nudge is kept only if it also beats the current best on a second set of games by a margin. The reward was first a win at 100 and a loss at up to 50 for the share of cards played; on 15-Nov-2026 it became a win at 100 and a loss at 91 minus the cards left in the hands minus twice the cards left in the draw pile (`scoreGame`). The one saved run below used the first scoring. A run is judged on games it never saw and saved to `tools/runs/`. Findings, 16-Nov-2026, table of four players, default deck: a first version, which kept any nudge that won on the games it was tuned on, overfitted (held-out reward 55.0 against 59.2 for the hand-set weights), so the fresh-games check was added. With it, 30 rounds found nothing that held up: held-out reward 58.54 against 58.64 for the current weights (3,000 games), win rate 21.5% against 21.7%. The hand-set weights are at a local optimum for this method, so nothing was promoted into `DEFAULT_WEIGHTS`. Moving to a learned policy is only worth trying now, and only for a table size where the win rate matters. A viewer and a way to start runs from the app are the later phase G.
- **How to Play pictures (F1, 16-Nov-2026).** `npm run screenshots` (Playwright, `tests/e2e/screenshots/how-to-play.shots.ts`, `screenshots.config.ts`) starts the app and writes the PNGs in `apps/client/public/how-to-play/` from the real screens, so they are made again whenever the screens change. The page has alt text and dimensions on every picture and loads them lazily; a smoke test checks that each has a description, that each loads, and that the page passes the accessibility scan. The pictures found two real bugs while being made: the "saving unavailable" notice took the board's grid row on the game screen (now it sits in the header), and the Settings dialog opened mid-game is the locked, view-only one, so the picture is taken from the lobby where it can be changed.


## 19. Amendments from the profile, statistics and achievements design (17-Nov-2026)

`docs/design/profile-stats-achievements.md` replaces phase 6 (the statistics page) and changes these earlier decisions. Where this section and an earlier one disagree, this section wins.

- **Section 2, guest history:** guests now keep their finished games in their own browser. They are still never sent to the server unless the player chooses to add them to an account.
- **Section 3, claiming a guest's earlier games:** a signed-in player is now offered, never forced, to add the games kept on the device to their account (`POST /api/me/history-import`).
- **Section 4, no offline queue:** a signed-in solitaire result that cannot be sent is kept on the device in a per-account outbox and retried. `GET /api/me` now returns `userId` so the browser can key it.
- **Section 9.2:** the end-of-game text for a signed-in player can also say "Saved on this device, will sync when you are online."; a guest sees "Saved on this device."
- **Section 9.3, statistics in SQL:** statistics and badges are now computed by pure TypeScript (`@upndown/profile`) over the user's rows, on the server for an account and in the browser for a guest, so the two cannot drift.
- **Section 10, API:** adds `GET /api/me/achievements?tz=`; `GET /api/me/stats?tz=` and `GET /api/me/games?cursor=` as planned; `POST /api/me/history-import`.
- **Section 11, client UI:** the Profile entry is in the header for guests too. The statistics page is a Profile page with Statistics and Achievements tabs. Still not built: the Account page and `DELETE /api/me`.
- **Section 16, phase 6:** done as the profile design describes, except for the Account page and account deletion.
- **Stored rows:** migration 005 adds nullable `robot_count`, `my_undos`, `my_reactions` and `played_last_card` to `game_results`.

## 20. As built, December 2026

Checked against the code on 21-Dec-2026. Where this section and an earlier one disagree, this section wins.

- **Stored settings document** (`storedSettingsSchema`, `packages/shared-types/src/schemas.ts`): `{ playerName, solitaire, multiplayer, enableSounds, showArrows, autoMarks, seenBadges }`, every field optional. `showArrows` is the pile-arrows choice; `autoMarks` is the list of auto-mark levels the player has on (`like`, `love`, `really_love`); `seenBadges` is the highest tier of each badge already announced.
- **First sign-in on a device** (`apps/client/src/auth/useAccountSync.ts`): "the server has settings" means the document has any of `solitaire`, `multiplayer`, `enableSounds`, `showArrows` or `autoMarks` (not "more than `playerName`" as in section 8). The account is the master for `showArrows` and `autoMarks` once it has them; an account that has settings but not yet these two takes this device's values once. `seenBadges` is merged (highest tier wins), so a device that knows fewer badges cannot erase them. After that, changes are sent whole, debounced 800 ms, last write wins.
- **On this device** the same choices are kept in `localStorage`: `upndown.arrows.v1` and `upndown.autoMarks.v1` (`apps/client/src/playerPrefs.ts`).
- **Routes** (`apps/server/src/auth/routes.ts`): as in section 10 plus `PUT /api/me/name`, `GET /api/me/achievements` and `POST /api/me/history-import`. `DELETE /api/me` is not built.
- **Cookies**: the OAuth state cookie is `__Host-upndown_oauth_state` (`upndown_oauth_state` over http), not `oauth_state` (`apps/server/src/auth/sessions.ts`).
- **Migration 006** adds nullable `my_lifelines` and `my_mark_follows` to `game_results` (`apps/server/src/db/migrations.ts`).
- **Saving games in progress** needs the full login configuration, not just `DATABASE_URL`: it starts only once auth is enabled (`apps/server/src/index.ts`, `auth.onEnabled`).
- **Robots and hints** use trained models (`packages/engine/models/robot.json`, `hint.json`) by default and fall back to the written strategy of D1 when a model is missing or `ROBOT_BRAIN` / `HINT_BRAIN` is `heuristic` (`apps/server/src/robot-brain.ts`). Hints in solitaire with cards 2 to 99, a hand of 7 or 8 and no wild cards come from the solitaire robot instead (`packages/engine/src/solo-brain.ts`, run in the browser by `apps/client/src/solo-robot.ts`), which also remembers the cards played. Robots at the standard table of two come from the table robot (`apps/server/src/table-robot/`). A table where only robots remain is ended after the kick time, which closes the "not built" item in C1.
