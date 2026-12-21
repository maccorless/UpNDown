Created: 21-Dec-2026

# UpNDown: sprint plan for the ideas chosen on 21-Dec-2026

Status: approved by Ken on 21-Dec-2026, with the decisions recorded below. Sprints 1 to 3 were built on 21-Dec-2026 (v1.71), with the changes noted as "As built" under each item. Facts were read from the code at v1.70 plus the changes of 21-Dec-2026.

Sizes: **S** about a day, **M** two to three days, **L** four days or more. Every item ships as its own commit with the full test gate, the version bump and the docs (`GAME_MECHANICS.md`, `requirements.md`, How to Play) in the same commit. Every new socket event goes in `eventRateLimits` with a Zod schema.

In this plan: draw-pile notices, an undo setting, silent tables, colourblind patterns, wild cards, a 0 to 100 score, Daily Deal and a guided first game. Playing over days with notifications (sprint 4) was skipped.
Deferred: backward steps of 5 or 20, because the robots would need retraining. Also deferred: six piles. Declined: replay with hindsight, and the other ideas listed in `FUTURE_IMPROVEMENTS.md`.

## Decisions (21-Dec-2026)

1. Solitaire follows the undo setting, defaulting to unlimited there.
2. A wild card acts as a backward 10 on whatever pile it is played on, and visibly turns into that card on the pile.
3. The score curve is `floor(99 × (played / total) ^ 3)` for a loss, and 100 for a win.
4. Daily Deal comparison shows no names: only a player's own score and the share of players they beat.
5. Sprint 4 (playing over days, notifications) is skipped.

---

## Sprint 1: quick wins (about a week)

### 1.1 Draw-pile notices (S)
A toast to everyone at the table when the draw pile reaches 10 cards ("10 cards left in the draw pile") and when it reaches 0 ("Draw pile empty: one card a turn is enough now"). Solitaire shows the same toasts.
- Server: after each accepted draw, emit a server-push event `game:drawPileNotice { left: 10 | 0 }` once per game for each threshold. The server remembers which it has sent, as it does for really-love announcements.
- Solitaire: the client works the notices out locally.
- Client: reuse the notice toast in `useGameSocket.ts`.
- Tests: fires once at each threshold, not again after an undo, and not for a threshold the game started below.

As built: worked out in each browser from the game state (`useDrawPileNotices.ts`), for tables and solitaire alike, so there is no `game:drawPileNotice` socket event. Each threshold is said once per deal, and not for one the game was already below when first seen.

### 1.2 Undo setting (S)
A per-game limit like the cheats: **off / once / unlimited**, in the Cheat codes group of Settings. "Once" means once per player per game, counted in `undosUsed` (already in the statistics).
- Replace the boolean `allowUndo` with a `CheatLimits` entry `undo`, read through `cheatLimitOf`. Old saves map `allowUndo: true` to unlimited and false to off.
- Solitaire follows the setting too, with **unlimited** as its default, so nothing changes for solitaire players unless they turn it down. Tables default to off, as today.
- The Undo button follows the limit: hidden when off, grayed out when used up, as the cheats are.
- Badges: "No Take-Backs" (undo allowed and never used) keeps working, and "Oops" counts undos as before.

As built: `cheatLimits.undo` was added, and `allowUndo` kept in step with it (on unless Off) rather than removed, so older servers, saves and result rows read it as before. `undoLimitOf` and `undoRefusal` decide. The Undo row sits just above the cheats in Settings.

### 1.3 Silent tables (S)
A game setting **Table talk: Marks (default) / Silent**. Silent is a hard option:
- Nobody can place marks, auto-mark does nothing, robots show none, and really-love notices are off.
- Server: `setReaction` refuses with "This is a silent table", and `syncRobotReactions` does nothing.
- Client: the reaction slots are hidden, and the Settings summary shows "Silent".
- Robots: the network reads marks as inputs, but with none it plays as it does when nobody marks. No retraining is needed.
- Badges: Backseat Driver and Called It cannot be earned at a silent table.

As built: a "Silent table" switch (`silentTable`) under Who can play?, not a two-way choice. With no marks, no really-love notice can be sent either.

### 1.4 Colourblind patterns (M)
A pattern on each pile type (for example a fine diagonal hatch on the descending piles), and a shape inside each mark next to its colour (Like ▲, Love ●, Really love ★), so no meaning relies on red against teal alone.
- CSS, plus a "Patterns on piles" switch under My settings, on by default.
- Tests: the axe contrast check in the e2e accessibility run, and screenshots in light and dark mode.

As built: the stripes on the descending piles only. The marks already differ in shape as well as colour (👍, ❤️, 🔥), so no shapes were added.

---

## Sprint 2: wild cards and the score (about a week)

### 2.1 Wild cards (M)
A game setting **Wild cards: 0 to 4 per deck**, default 0.
- **The rule:** a wild card can be played on any pile, and it acts as a backward 10 there. An up pile on 45 goes to 35, and a down pile on 60 goes to 70. An up pile cannot go below 1 and a down pile cannot go above 100. It counts as one of the turn's required plays, and as a backward 10 for statistics and badges (Rewind, Time Machine, Perfect Ten).
- **The effect:** the wild card (its own face, a star) lands on the pile, then flips and turns into the backward-10 card it became (for example 35), with the "-10!" flash the board already shows for a backward 10. With reduced motion turned on, it shows the new card straight away with the flash.
- Engine: a card with `wild: true` and no number is shuffled into the deck. `isValidPlay` accepts it on any pile, and the pile's top becomes the new value. The played-card record keeps both the wild card and the value it became, so The Full Monty and the card seeker stay right.
- Robots and hints: the trained models have never seen a wild card. When the deck has wild cards, they use the written strategy with one extra rule: keep a wild card for a pile that is about to be blocked, and play it there. Retraining with wild cards can come later, alongside the backward steps of 5 and 20.
- Statistics: add `wildsPlayed` to the player statistics and the result row.

As built: the landed card keeps its id and the `wild` flag with its new value; The Full Monty leaves a wild top out, so the real card of that number shows where it is. The written strategy's extra rule is a cost for spending a wild card (`WILD_KEEP`), so it is kept while a good play exists. `wildsPlayed` is in the game statistics only, not yet in the result row. A wild card on a pile still at its start (1 or 100) changes nothing.

### 2.2 A 0 to 100 score (M)
Every game gets a score. A win scores 100. A loss scores `floor(99 × (played / total) ^ 3)`, a curve that rewards the last few cards most. With 98 cards, ending with 49 left scores 12, 10 left scores 71, 3 left scores 90, and 1 left scores 96. Cards left count the same whether they are in hands or in the draw pile.
- The end screen shows it, and so does the profile: best score, average of the last 10, and a sparkline.
- The result row gains `score` (migration 007), and older rows are scored from their stored card counts.
- `scoreGame` in the engine stays as the simulator's own measure. The new score is a separate function in `packages/profile`, shared by client and server.

As built: `gameScore` in `packages/profile/src/score.ts`. No `score` column: every row, old or new, is scored from its stored card counts when read, which gives the same numbers without a migration (so migration 007 went to the Daily Deal).

---

## Sprint 3: Daily Deal and the guided first game (about a week and a half)

### 3.1 Daily Deal (L)
One solitaire deal a day, the same for everyone: Normal settings, with the deck shuffled from the date (UTC) as the seed. It can be played once. Undo and cheats are off, and leaving counts as finished.
- Landing screen: a third card, "Daily Deal: 21 Dec". Once played, it shows today's score and how many days in a row the player has played.
- Comparing, with no names: the player sees their own score and the share of players they beat. Signed in, the result goes to the server, and `/api/daily/<date>` returns how scores spread (counts in bins). Guests can compare against that spread, but are not counted in it.
- Sharing: a "Copy result" button with a short text, such as "UpNDown Daily 21 Dec: 87/100".
- Seeds: the engine already shuffles from a seed (`seededRandom`, `shuffleWith`). Days are numbered from a fixed start, so any day's deal can be replayed.
- Privacy page: a signed-in player's daily score is used, without their name, in the spread everyone sees.
- Depends on: 2.2 (the score).

As built: the deal and settings are in `packages/shared-types/src/daily.ts` and `packages/engine/src/daily.ts`; the browser part is `apps/client/src/daily/`. The server takes today's or yesterday's score only (`POST /api/me/daily`, migration `007_daily_results`). A day's game also counts as an ordinary solitaire game in the statistics.

### 3.2 Guided first game (M)
A new player's first solitaire game, offered once from the landing screen ("New here? Play a guided game"). It uses a fixed, friendly deal and a coach panel that explains each step and suggests the next move. The hint model picks the move, and its reasons give the explanation.
- It covers: up and down piles, the backward 10 (the deal gives one early), the minimum per turn, the empty draw pile, and winning.
- Steps move on when the player makes the suggested move or any other legal one. The coach comments on a different choice but does not block it.
- It does not count for statistics or badges, except a new "Graduate" badge.
- Test: a scripted run through the whole guided deal in e2e.

As built: the deal is 2 to 41 with a hand of 6, seed 8 (its first hand holds 11 and 21). The coach suggests the written strategy's move, not the network's, because the written strategy is known to win this deal, so following the coach always wins; the explanation is the coach's own lesson text, not the network's reasons. Guided games are stored with a `guided-` run id and left out of the statistics and every badge but Graduate. Test: `tests/e2e/specs/guided.spec.ts`.

---

## Sprint 4: skipped

Playing over days with "your turn" notifications, and the installable app it needs, were skipped by Ken on 21-Dec-2026. The installable app stays in `FUTURE_IMPROVEMENTS.md`.

---

## Order and dependencies

1. Sprint 1 items are independent and can go in any order.
2. Wild cards (2.1) and the score (2.2) are independent. The score must come before the Daily Deal (3.1).
3. After each sprint: update the changelog (`docs/toshare/changelog.md`) and How to Play's screenshots if the screens changed.
