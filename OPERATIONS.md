# Operations Runbook

## Runtime Characteristics (v1)

- Multiplayer game state is in memory, and where a database is connected (login fully configured, see `DEPLOYMENT.md`) games being played are also saved to it (`live_games`) and restored when the server starts. The `robot_log` column holds the moves and marks the table robot remembers; a game without it, or with one that does not match the saved game (possible after a rollback to an older version), is played on by the older robot.
- Without a database (the Skiff version) a server restart clears active games.
- Orphaned game cleanup:
  - Lobby games with no connected players: removed after 5 minutes.
  - Lobby games nobody has touched for 60 minutes: removed even with a player connected.
  - Active games with no connected players: removed after 7 days, guest or signed-in tables alike. When the server is full (500 games), creating a game first removes the game left alone longest (logged as `game.evicted_for_room`).
  - Cleanup loop runs every 60 seconds.
  - A table where only robots remain is ended after the kick time (90 seconds), logged as `game.abandoned_robots_only`.

## Health and Logs

- Health endpoint: `GET /health`
- Structured server logs include:
  - `server.started`, `server.stopping`, `server.stopped`
  - `socket.connected`, `socket.disconnected`
  - `game.created`, `game.joined`, `game.rejoined`, `game.started`, `game.ended`, `game.left`, `game.player_kicked`
  - `game.*_failed` error events and `game.*_rate_limited`. For a message that fails its schema, `error` holds the first three problems and how many more there were, never the whole list; the player gets one plain sentence
  - `game.orphans_reaped`, `game.abandoned_robots_only`
  - `game.results_recorded`, `game.result_write_failed` (results saved for signed-in players)
  - `auth.enabled`, `auth.disabled` (with the reason), `auth.*_failed`
  - `live.loaded`, `live.active`, `live.write_failed`, `live.lock_lost` (saving games in progress)
  - `robots.brain`, `hints.brain` (which strategy robots and hints use)
  - `last_ten.ready` (how many puzzles), `last_ten.first_weeks_only` (`LAST_TEN_KEY` missing or wrong), `last_ten.off` (no puzzle files), `last_ten.picture_failed`, `last_ten.counts_not_saved`
  - `last_ten.feed` (which partner took the feed), `last_ten.feed_key_ignored`, `last_ten.stats_key_ignored`
  - `robots.table` (whether the table robots are on, one line for tables of two and one for larger tables, and any failure of their threads; after a failure the older robot plays and a new thread may start 10 seconds later). A missing network file (at start), a file that will not load (when the first game for it starts) and thread failures are logged at `warn`; `TABLE_ROBOT=off` is `info`
  - `game.robot_step` (with `tableRobot`: `moved` or `no answer`, and `ms`, how long the table waited for it, when that robot was asked)
  - `cors.origin_rejected` (names the refused origin)

## Common Operational Checks

1. Verify service is healthy:
   - `curl https://<server-domain>/health`
2. Confirm CORS config:
   - `ALLOWED_ORIGINS` contains the exact public URL(s) of the app.
3. Confirm proxy settings:
   - `DEPLOY_TARGET` is set (`skiff` or `railway`). The client address is deliberately not logged; `test/deploy-target.test.ts` covers how each target counts proxies.
4. Validate multiplayer smoke path:
   - create -> join -> start -> play -> end turn.

## Is UpNDown Daily working as a business?

Open `/daily/stats` with the account of `OWNER_EMAIL`: the two goals, each day, each puzzle, each player, and today's fastest five. After the first time, a Stats button is at the top right of the puzzle's page. The front page's Stats button opens `/stats`, the full game's statistics; each page links to the other. Games are counted wherever a database is connected (`play_counts`); a count that could not be saved logs `play_stats.count_not_saved` and is lost. The same numbers as JSON, without signing in:

With `LAST_TEN_COUNTING=on` and `LAST_TEN_STATS_KEY` set:

```bash
curl -H "Authorization: Bearer $LAST_TEN_STATS_KEY" "https://<server-domain>/api/last-ten/counts?days=30"
```

- **Visits per share** (goal 0.5): opened result links divided by results shared. Copying the picture or the address by hand is not seen.
- **Back the next day** (goal 0.33): of those who finished day d, the share whose browser came back on day d+1. A browser remembers its own last day; the server is told only that somebody returned. **Back the next week** is the same with d+7.
- These are what browsers report, and anyone can send a report, so they are indicative, not an audit. `refused` is how many were turned away for coming too fast since the server started; if it grows on an ordinary day, treat that day's numbers with care.
- **Finish rate**, and solving times per puzzle in bands, which test the predicted difficulty.

### How hard are the puzzles really?

```bash
curl -H "Authorization: Bearer $LAST_TEN_STATS_KEY" "https://<server-domain>/api/last-ten/grading" > grading.json
npx tsx packages/engine/tools/last-ten-learn.ts grading.json
```

For each puzzle so far: starts, solves, solves without help, the median time, and `measured`, how hard it proved with the players' own speed taken out (above 0 is harder than average). It uses each player's first play, guests included, and names nobody. The tool compares this with the predicted difficulty and with each thing the prediction could be made from. Trust it from about 30 puzzles with 20 solves each. It changes nothing by itself: a better prediction goes in `packages/engine/src/last-ten-grade.ts`, and a new bank may only replace puzzles whose day is well ahead.

### A name or time on the fastest five has to go

`update last_ten_plays set bar = 'quick' where puzzle_no = <no> and user_id = '<id>';` takes a play off the list. For a bad name, change `settings->>'playerName'` in `users`, or set `name_confirmed` to false, which shows the player as Guest.

## Incident Response

### Users cannot connect

1. Check server deployment status and `/health`.
2. Check server logs for `process.uncaught_exception` or repeated `game.*_failed`.
3. Verify `ALLOWED_ORIGINS` matches the URL users open (the server serves the client from the same origin).

### Users cannot join private/public lobbies

1. Check logs for `game.lookup_failed` or `game.join_failed`.
2. Validate game is in lobby and not full.
3. If lobby appears stale, verify orphan cleanup logs.

### Lost active games after restart

Expected only when no database is connected, or when it was down for the whole game. With saving on, a restarted server loads games from the database (log lines `live.loaded`, `live.active`); players rejoin from the home page ("Rejoin game") or, signed in, by opening Multiplayer. The log line `live.write_failed` means the database is not accepting saves; the page tells players. Railway starts the new deployment before it stops the old one, so the new process waits for a Postgres advisory lock (`live.lock_lost` and repeated `live.active` waits are normal during a deploy). Setting `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` (about 15) gives the old process time to save its last moves.

## Graceful Shutdown

Server handles `SIGTERM` and `SIGINT`:
- stops the cleanup loop and saves games in progress one last time (when saving is on)
- closes the database connection, the socket server and the HTTP server
- exits cleanly (`server.stopped`, or `server.stop_failed` with exit code 1)

Uncaught exceptions trigger shutdown with non-zero exit.
