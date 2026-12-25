# Up-N-Down — Game Mechanics and Implementation Guide

## Joining a game in progress

By invitation only, and the host decides. The host's Invite button shows only while the table has a free seat (fewer players than `maxPlayersFor` the settings allow). The host makes a single-use invitation (`game:createInvite`; a link with the game code and a random token, good for 30 minutes, at most 10 waiting). Whoever opens it asks to join (`game:requestJoin`, with their name); every bad, used or expired invitation, and any game that does not exist or is not being played, is answered the same way. Only one request can wait on an invitation, and it lapses after 2 minutes. The host is asked (`game:joinRequest`) and answers (`game:resolveJoin`). Asking takes nothing from the game. On a yes the server re-checks everything (the game, the host, the table size and deck limit, the account, the invitation, the cards), deals the newcomer a full hand (or what is left) from the BOTTOM of the draw pile so what the active player draws next is undisturbed, adds them last in the seating order, issues a rejoin token, records their account, and uses the invitation up. Every other hand, every pile, whose turn it is and how far into it stay as they were. An admission that would end the game is refused. It is allowed at any time while the game is being played, clears the undo history, keeps what an account used before it was removed (a single-use cheat stays spent), and one account still holds only one seat in a game.

## Robots

The host can fill seats with robots in the lobby (`game:addRobot`, `game:removeRobot`). A robot is a seat the server plays, named after a random famous mathematician not already at the table (one word, from the list in `apps/server/src/robot-names.ts`) and marked `[Robot]`: it counts toward `minPlayers` and `maxPlayers` and the deck limit like anyone, there must be at least one person, and it has no connection, account or rejoin token. Robots play through the same rules as people. They choose with a trained network (`packages/engine/models/robot.json`, about 245,000 numbers, run in TypeScript on the server): it sees what a player at the table sees (their own hand, the pile tops, the size of the other hands, the marks on the table) plus the public list of cards already played, and never another hand or the draw pile order. It is told which seats are robots (their marks are exact and instant) and which are people (theirs may be late). For cheats (skip, trade), for a move the rules refuse, for tables the network was not built for (more than 6 players, a hand above 11, card values above 99) and on any error, the robot uses the written strategy of `strategy.ts` instead; `ROBOT_BRAIN=heuristic` switches the network off. Measured over thousands of games the network plays clearly better than the written strategy (see `docs/plans/2026-11-17-training-final-report.md`).

At a **table of two** with cards 2 to 99, a hand of 7, two cards a turn, no refill during the turn and marks allowed (not a silent table), with any number of wild cards and any setting of Skip and Trade, the robot is a stronger one (`apps/server/src/table-robot/`, with its file `packages/engine/models/table-two.bin`, about 10 MB, never sent to a browser). It weighs its best few moves by playing them out in up to 16 possible tables dealt from what it knows. It knows what a person in its seat could know: its own cards and when it drew them, every move made and the marks shown since the deal, the number of cards in the other hand and the draw pile, how many wild cards are still out, and what is left of each player's skips and trades. It never makes the skip that loses the game. It is never told another hand, or the cards or order of the draw pile. An undone play is dropped from what it remembers. It thinks in one thread shared by all tables, for at most a quarter of a second a step, on top of the pause below; if it has no answer 0.4 seconds after being asked, or fails, the robot described above makes that move, so the table never waits longer. An answer for a moment that has passed (the game ended or started again, everyone left) does nothing. What it remembers is kept by the server for that game only, is saved and restored with the game, and is never sent to a client; a game restored without it is played on by the robot described above. `TABLE_ROBOT=off` switches it off.

At a **table of three to six** with at least two robots and at most two people, cards 2 to 99, no refill and marks allowed, a stronger robot plays too, if there are wild cards (hand of 7, two cards a turn) or the table is at Hard (hand of 6, three cards a turn), with any setting of Skip and Trade. It has a network of its own (`packages/engine/models/table-many.bin`, about 10 MB) and a thread of its own, knows the same kind of things as the robot for two and nothing more, and falls back in the same way, but it takes the network's best move at once instead of playing moves out. At the other tables of three or more it did worse beside people than the robot described first, so that one plays there. If someone joins such a game under way, the first robot takes over.

Next to each robot the table shows the cards it played on its last turn, in the order played: "skipped" after a skip, and nothing before its first turn. These cards are public. They stay up until the robot's next turn, because robots play too fast to follow.

Robots also **show reactions**: after every play, each robot that is not on turn marks every pile by how good its best card for that pile is (really love: a backward 10 only; love: a card within 3% of the deck of the top, 2 steps with the default deck; like: within 10.5%, 10 steps; nothing otherwise), and a robot on turn shows none (a person's own marks, by contrast, stay up through their turn; see Pile Reactions). Robots' marks are never announced. People's marks are read by the robots. A robot waits a pause after each thing it does (every card it plays and its end of turn, not once per turn), so a pause in which the others can react before it plays (0.8 to 1.6 seconds at a table with a person unless the host chose another in the table settings, `robotPauseMs`: 0.1, 0.4, 0.8, 1.5 or 3 seconds, each plus up to as much again at random; 150 ms at a table of robots only, whatever the host chose; the server defaults are `ROBOT_PAUSE_MS`, `ROBOT_PAUSE_JITTER_MS` and `ROBOT_PAUSE_ROBOTS_ONLY_MS`), and it reads the marks on the table at the moment it plays. The turn is planned and names the exact moment it was planned for, so a step planned for a moment that has passed does nothing. Robots only act while a person is connected; with every person away they wait, and after the kick time (90 seconds) a game with robots and nobody left is over, recorded as abandoned for each signed-in person (if a card was played in it). They cannot be kicked, are skipped when the host seat is lost (only a person can take over), and no result is recorded for them (the player count still includes them).

## Cheats

Each cheat is off, once (one use per player per game) or unlimited, set per game (`cheatLimits`). Cheats are used before the game ends, never to rescue a lost game, and none can be undone.

- **Card seeker (`lookup`)**: ask where a card is. Only the asker is told; everyone else is sent `game:cheatUsed` (who and which cheat, nothing about the card). Hotkey Ctrl/Cmd-P.
- **Card seeker, outside the game**: a card that is not one of the game's cards (for example 65 in a game of 2 to 59) is answered as outside the game. It is not counted as a use.
- **Nas check (`nas`)**: the card seeker's check, for a player whose name is Nas (any capitals, spaces at the ends ignored). A second player with the same name is renamed Nas-1 and keeps the check. It has no setting of its own: it is on, unlimited, whenever the game has another cheat on, and it is not listed in Settings or the cheat summaries. Each check also counts as a lookup. Nobody else is told it was used. Hotkey Ctrl/Cmd-Shift-K. Solitaire has no player name, so there is no Nas check in solitaire.
- **The Full Monty (`monty`)**: a grid of every card from 1 to 100, colored by where each card is: in the draw pile, in your hand, in another player's hand, on top of a pile (hatched), or played to a pile and no longer on top (a pile keeps only its top card, so played cards are the ones in neither the draw pile nor a hand). The grid is ten by ten, so a card and the one ten above or below it share a column. Cards outside the game's range are gray. Only the one asking sees the grid; the others are told one was used. Its limit is set in Settings like the others, and it works in solitaire too. Each use also counts as a lookup. Hotkey Ctrl/Cmd-Shift-M.
- **Skip (`skip`)**: on your turn, before playing a card, pass without the minimum. Not offered in solitaire. No refill. A full round of skips with no card played by anyone (as many skips in a row as there are seats, counting seats whose hands are empty) ends the game as a loss. Ctrl/Cmd-S, with a confirmation.
- **Trade (`trade`)**: swap a hand card for the next draw card; the card you give goes back into the draw pile at a random position. Active player only. Once is one trade per player per game; unlimited is one trade a turn, as often as you have turns (in solitaire, which has no turns, one trade between cards played). Ctrl/Cmd-Shift-X.
- **Hint (`hint`)**: suggests the best play (or to end the turn, skip or trade) from what the asker can see: their own hand, the pile tops, the size of the draw pile and of the other hands, never the order of the draw pile or the cards in other hands. In solitaire at Normal or Hard it also remembers which cards have been played (see below). Only the asker sees it, nobody is notified, it is counted in the statistics. Hotkey Ctrl/Cmd-Shift-H. Worked out by the server in multiplayer (`game:hint`) and in the browser in solitaire. With the screen-only network (`packages/engine/models/hint.json`, which has no access to the played-card record) the answer comes with a headline and one to three reasons a player can check: the size of the move, a backward 10, which of your cards it leaves able to follow, cards it would strand, what a teammate has marked, or, when none of those explains the move, a plain statement that the trained model weighs the whole hand. In **solitaire at Normal or Hard** (cards 2 to 99, a hand of 8 or 7, no wild cards) the hint comes from a stronger solitaire robot (`packages/engine/src/solo-brain.ts`, with its file `packages/engine/models/solo-brain.bin`). It is told the pile tops, the hand, and the set of cards not yet seen, which a player who remembers every card played also knows; it is never told their order, and reshuffling the draw pile does not change its hint. It weighs each good play against every card that could come next, and the closest contenders two and three draws ahead (on a slow device it stops looking further after 1.5 seconds and gives the best so far), and with two cards or fewer in the draw pile it works out the exact chance of winning. It runs in the browser, in a web worker. Its one to three reasons (`solo-explain.ts`) are facts a player can check (a backward 10, the smallest move, or a bigger step and what the robot thinks of the smallest one; a backward 10 that can follow; a pair ten apart that is kept) and the chance of winning, which is the robot's own estimate (what it chose by) corrected to match how often the robot won from such positions in 6,500 of its own games; with two cards or fewer in the draw pile it is exact. Its file (about 8 MB, one file for both levels) is downloaded once, in the background, when such a game starts or is resumed with a hint still to be had (the Hint cheat on, and not a single use already spent), or as soon as hints come on; the game does not wait for it, and the request carries no data. Opening the app, the menu or Settings downloads nothing, nor does a game with hints off or with other rules, and starting a game with other rules lets go of the robot. If the download fails nothing is said, and the next hint tries again. While it is downloading, a notice reads "Downloading hint model" with the percentage, and it goes when the file has arrived or failed (a file already in the browser's cache shows no notice). If the robot has not answered in 4 seconds, or fails, and in every other solitaire game, the hint comes from the screen-only network, whose file is fetched the first time it is needed; with no connection, or on any error, the written strategy gives the hint without reasons. A hint still being worked out when the game moves on is not shown. Skip and trade suggestions always come from the written strategy. `HINT_BRAIN=heuristic` switches the network off on the server; it does not affect solitaire.
- **Auto-mark piles** is a player setting, not a cheat: it has no limit and nothing is counted. Tables only (never in solitaire, where nobody can react to the player). A person chooses any of three levels, each with its own box: **Like**, **Love** or **Really love**. For each pile, the server marks it at the level the person's best card for it gives (`senderLevel`, the rule the robots use), but only if that level is ticked; a level not ticked is not marked, even if it is the best card (so ticking only Like does not mark a pile whose best card is a backward 10). Marks are brought up to date after every play while the person is off turn; on their own turn their marks are left as they are (a reminder to them), except the mark on a pile they play on, which is worked out again at once from the cards left, and brought up to date when the turn is over. Un-ticking a level takes down the marks at that level (at once while off turn, at the end of the turn when on it). The server changes only the marks it placed itself: a mark a person sets or clears by hand stands, whatever their ticked levels, until their own turn is over (hand marks clear then), and it is the mark that earns the Called It credit. The choice is stored on the player as `autoMarks` (kept in the fixed order Like, Love, Really love; a player with none has no key) and survives a rejoin. It is kept on the device (`upndown.autoMarks.v1`; a device with the old single switch `upndown.autoMark.v1` on gets all three) and, when signed in, with the account. The client tells the server through `game:setAutoMark` (payload `{ gameId, levels }`, only while a game is being played).
- **Really-love notices.** When a person sets a really love, by hand or by auto-mark, the server sends `game:reactionNotice` (`{ playerId, playerName, pileId }`) to the whole table, and every client shows "`name` really loves pile N" (N is the pile's number, from 1). Only really loves are announced, and only for people: robots' marks are never announced, and neither are likes or loves.
- Skip and trade clear the undo history. A lookup or hint is not refunded by undo, and an undo does not change the auto-mark choice.
- The panel opens by double tapping the logo or from the Cheats button; the keys are accelerators only. On a phone there are no keys: the Cheats button shows on the board while the game has a cheat that can still be used, and Settings says so under Cheats.

## Game Overview
Up-N-Down is a cooperative card game where players work together to play all cards from their hands onto four foundation piles. The game features unique ascending and descending rules with a special "backward-10" move that adds strategic depth.

**Game Modes:**
- **Multiplayer**: 2–6 players, turn-based cooperative play
- **Solitaire**: Single player, continuous play for practice and solo challenge

---

## Core Game Mechanics

### Foundation Piles

The game features **4 foundation piles** with distinct placement rules:

#### Ascending Piles (2 piles)
- **Starting value**: 1 (or `minCardValue - 1`)
- **Normal play**: Card must be higher than the current top card
- **Special play**: Card exactly 10 lower than the current top card

**Example**: If pile shows 67
- ✅ Valid: Any card 68–99 (normal ascending)
- ✅ Valid: 57 (67 − 10, backward-10 rule)
- ❌ Invalid: Any card < 57 or 58–66

#### Descending Piles (2 piles)
- **Starting value**: 100 (or `maxCardValue + 1`)
- **Normal play**: Card must be lower than the current top card
- **Special play**: Card exactly 10 more than the current top card

**Example**: If pile shows 34
- ✅ Valid: Any card 2–33 (normal descending)
- ✅ Valid: 44 (34 + 10, backward-10 rule)
- ❌ Invalid: Any card > 44 or 35–43

### The "Backward-10" Rule

This special move is crucial for strategic play and recovery from difficult situations:

**Purpose**: Allows playing in the opposite direction by exactly 10 points
**When to use**:
- When piles are "stuck" close together
- To create opportunities for other players
- As a last resort to avoid game loss

**Wild cards** (setting *Wild cards*, 0 to 4, default 0, in Fine-tune the deal): this many extra cards, with no number, are shuffled into the deck. A wild card goes on any pile and counts as a backward 10 there: on an up pile it lands as the top minus 10 (never below 1), on a down pile as the top plus 10 (never above 100). On a pile still at its start (1 or 100) it lands as that start and changes nothing. In the hand it shows a star; on the pile its star face turns away to show the number it became, with a small star in the corner (no animation with reduced motion). It counts as a special play, flashes "-10!", and is counted as `wildsPlayed`. It never says anything about which pile a player wants (auto-marks and robot marks ignore it), and The Full Monty shows the real card of that number where it really is. With wild cards in the deck, robots and hints use the written strategy, because the trained network has never seen one. At a table the strategy keeps a wild card once the turn's minimum is played. The deck size (and so the players a deck can deal to) includes them. A deck with wild cards is not the standard deck, so the Speedrunner badge does not count it.

**In the hand**: cards exactly 10 apart are linked, so a player can see their backward 10s: each run of two or more cards each 10 above the last (14, 24, 34) gets its own shading and border. A gap breaks a run (14 and 34 without 24 are not linked), and wild cards are never in one. The link is shown in solitaire and at tables, and each card's label names the cards it is linked with, for screen readers. On the player's turn, a card that can be played at that moment as a backward 10 on some pile has flames on it (still ones where the device asks for reduced motion), and its label says so; wild cards, which always can, have none.

**Statistics tracking**: Backward-10 moves are counted as "special plays" in game statistics. A backward 10 played when no card in the hand, the card played included, had a normal play on either pile is also a **lifeline** (the Lifeline badge, and "Lifeline!" on the flash).

### Card Distribution

**Configurable parameters** (set by host in game settings):
- Card range: Default 2–99 (configurable: lowest card 2–80, highest card up to 99, at least 18 cards in the deck)
- Hand size: Default 7 cards (configurable, UI range 5–11). The deck is checked against it: a table never holds more players than the deck can deal a full hand to (cards in deck divided by hand size), settings that cannot deal the minimum table are refused, and the game refuses to start rather than deal uneven hands
- Min cards per turn: Default 2 (configurable, range 1–3)
- Draw pile: Contains all remaining cards after initial deal. Everyone is told (a toast) when it reaches 10 cards left and when it is empty, once each per game

**Default configurations**:
- Multiplayer (2–6 players): 7 cards per player, no auto-refill
- Solitaire: 8 cards in hand, cards 2 to 59, auto-refill always on (the Easy preset). Trivial (9 cards, 2 to 29), Normal (8 cards, 2 to 99) and Hard (7 cards, 2 to 99) are one choice away in Settings. Solitaire has no turns, so the presets' cards-per-turn and auto-refill values do not apply there and Settings does not show them
- Table presets (Settings, Game rules): Trivial 2–29, hand 9, 1 a turn, auto-refill on; Easy 2–59, hand 8, 1 a turn, auto-refill on; Normal 2–99, hand 7, 2 a turn; Hard 2–99, hand 6, 3 a turn. Solitaire has the same levels with a hand of 8 at Normal and 7 at Hard. Anything else shows as Custom. Saved settings are never changed: solitaire saved with 7 cards, which was Normal until version 1.83, now shows as Hard and is the same game, and one saved with 6 shows as Custom

---

## Game Flow

### Multiplayer Mode

#### 1. Game Setup
1. Host creates game and receives a unique 6-character game ID
2. Other players join using the game ID (or a shareable invite link)
3. Host configures settings (optional)
4. Host starts game

#### 2. Turn Structure
**Each turn consists of**:
1. Player plays at least the minimum required cards (default: 2)
2. For each card played:
   - Select card from hand
   - Click a valid foundation pile
   - Card moves to the pile top
   - Hand auto-refills after each play (if `autoRefillHand` is enabled and draw pile has cards)
3. Player clicks "End Turn" button. A play that empties the player's hand (with the game still on) ends the turn by itself, and the undo history goes with it
4. At turn end (if `autoRefillHand` is disabled) player draws replacement cards up to hand size
5. Turn advances to next player

**Undo functionality** (at a table requires `allowUndo: true`, and the Undo button shows only then; Settings has no switch for it, so it is off unless the settings were made elsewhere. Solitaire always offers undo, whatever `allowUndo` says):
- Players can undo plays back to the beginning of their current turn, one at a time
- Cannot undo after clicking "End Turn" (stack clears on end-turn)
- Undo is server-authoritative in multiplayer (snapshots are recorded only for plays the engine accepts, capped at 100); client-side in solitaire
- Statistics are rolled back with the play, except what cannot be taken back: cheats used, pile marks placed, and the undo itself (each player's `undosUsed` goes up by one for the player who undid). One engine function, `carryAfterUndo`, does this for the server and for solitaire.

**Minimum cards per turn**:
- **Normal stage** (draw pile has cards): `minCardsPerTurn` (default 2)
- **Final stage** (draw pile empty): 1 card minimum
- Players may always play more than the minimum

**Auto-refill behavior** (configurable via `autoRefillHand`):
- **Enabled**: Draw immediately after playing each card
- **Disabled** (default): Draw all replacement cards at end of turn

#### 3. Player Order
- Turn-based, sequential rotation
- Players whose hands are empty are automatically skipped
- Game continues until all players empty their hands or no valid moves exist

#### 4. Win/Loss Detection
**Win condition**: All players have empty hands
**Loss condition**: Current player cannot satisfy the minimum card requirement and has no legal plays

Game automatically checks for valid moves and declares win/loss after every card play and turn transition.

**Closing the browser mid-game.** This browser keeps the player's seat for up to a week, as long as the server keeps a game nobody is connected to. A player with a seat in a game still being played sees **Rejoin game CODE** on the front page and at the top of the Multiplayer screen. Clicking it takes the seat back if the server still holds the game. The server holds a game for 30 minutes after its last move when nobody is connected. If every person at the table is signed in, it holds the game for a week instead, so a group can play across several days, and robots do not end such a table. A table with a guest in it keeps the 30 minutes, and a guest table with robots ends 90 seconds after its last person goes. A seat is kept only in the browser that held it, for two hours (a week when signed in). The front page offers a saved seat only when the server still holds it (`POST /api/seat-check`), so a seat whose game is gone, or that the host removed, is not offered. Another browser or device needs a signed-in account to take the seat back.

- Undo (setting *Undo*: Off, Once or Unlimited): Off by default at a table, Unlimited by default in solitaire. Once allows one undo for the whole game. The Undo button shows only when the game allows undo, and is greyed out once the one undo is used
- Silent table (setting, tables only, default off): nobody can mark the piles, by hand, by auto-mark or as a robot; the mark slots are not shown

---

### Solitaire Mode

Choosing Solitaire opens a setup step, not a game: it shows the settings the next game will have (cards, hand size, cheats), with **Start Solitaire** and **Change settings**. Settings can be changed there and are fixed once a game is dealt (the Settings button then shows them view only). The setup step also lists your own settings (sound effects, pile arrows), and the multiplayer start screen shows the table settings and yours the same way. After a game ends, **Change settings** ends it and opens the settings, **Play Again** deals another with the same settings, and at a table any player still there can start it. Back to Lobby returns to the home page (at a table, only the host can take it back to the lobby).

**Differences from multiplayer**:
- No turns — continuous play
- No minimum card requirement enforced
- `autoRefillHand` always `true`
- Play as many cards as possible
- Perfect for learning game mechanics
- No pile reactions (not needed in solo play)
- Undo stack is client-side only

### Daily Deal

One solitaire deal a day, the same for everyone, offered on the landing screen ("Daily Deal · 21 Dec"). Days are UTC dates; the deck is shuffled with the day's number (days count from 1 January 2026) as the seed, so any day's deal can be dealt again. It is played at Normal settings (2 to 99, a hand of 8; days up to 24 December 2026 have a hand of 7) with undo and every cheat off, and only once: leaving before the end counts as finishing, with the cards still left. A game left part-way and saved on the device is picked up from the Daily Deal card, and cannot be thrown away to play the day again. Once played, the card shows the score, how many days in a row the player has played, the share of signed-in players the score beat, and **Copy result** ("UpNDown Daily 21 Dec: 87/100"). Signed in, the game's card plays are sent to the server (`POST /api/me/daily`, today or yesterday only; the first result for a day is kept), which replays them on the day's deck and works out the score itself, so a score cannot be made up; plays that are not legal are refused. `GET /api/daily/<date>` gives how the day's scores spread, as counts in 11 bins (0–9 … 90–99, and 100), with no names; guests compare against it but are not counted. The game also counts as an ordinary solitaire game in the statistics.

### UpNDown Daily (the daily puzzle)

A two-minute puzzle at `/daily`, one a day from midnight in Chicago (summer time included), the same for everyone, numbered from 21 December 2026 (No. 1, a Monday). It is separate from the Daily Deal.

- **Board:** one Up pile and one Down pile, each showing a card, and ten more cards face up in three stacks of 4, 3 and 3. All twelve numbers are different, from 2 to 99. Nothing is hidden.
- **Play:** only the front card of a stack can be played. Up takes a higher card, Down a lower one, and either takes a card exactly 10 back, as in the full game. All ten must be played.
- **One answer:** in every puzzle there is exactly one way to do it: which cards go on each pile, in what order. Attending to the two piles in a different order is the same answer. Two solvers written separately agree on this for every puzzle (`packages/engine/src/last-ten.ts`; `tools/last-ten-check`).
- **Fairness:** the puzzle is won by judging what each play leaves. A wrong play always shows itself on the board (a card with no way onto a pile, or nothing left to play) within four more plays; if the closest first play is wrong, that shows within two, and on Mondays and Tuesdays the closest first play is right. Taking the closest card every time is never sure to work.
- **Grades:** 1 (Monday) to 5 (Sunday), by how far ahead you must look and how often two simulated players succeed. A prediction until real solving times confirm it.
- **Help:** take back and start over are free. The board strikes through any card that has no way onto either pile any more. **Check** takes back every play since the first wrong one, and is shown in the result (the first press says so and asks for a second).
- **Practice:** someone who has not finished a puzzle yet, and has not begun today's, is offered a practice game under Start. It is always the first day's puzzle (No. 1, 21 December 2026). It has no clock, and nothing of it is kept, counted, sent or shared; Check works at the first press. No. 1 can still be played from the calendar afterwards.
- **Result:** the time (counted only while the page is in view), and at which of the ten steps a wrong turn was made, how many times. A wrong turn is a play after which the puzzle can no longer be solved. It is shared as a picture and a link (`/daily/r/<puzzle>-<seconds>-<wrong turns by step>-<checks>`), which opens today's puzzle. The link names nobody.
- A game begun before midnight in Chicago may be finished up to an hour after it and still count for its day; later, it can be finished but does not count towards a run.
- **Your days:** a calendar of every day so far, with the time, take-backs (starting over is one) and checks of each solved day. A missed day can be played from it. A puzzle solved after its day is shown as such and counts for the calendar only, not for the run or the fastest five; solved without help, it is told where it would have placed that day. It is kept with all other plays.
- **Signing in** (optional, the same account as the full game) keeps the days with the account, on every device; what this browser played as a guest joins it. After signing out the browser starts empty.
- **Fastest five:** the day's five fastest solves with no take-back and no check, on the start and result screens. The time is the server's own, from Start to the last play, and does not stop while the page is out of view (the browser's time is used if it is longer, as when a start was slow to arrive). Only a first play counts: one for each account, and one for each internet connection (IPv4 address or IPv6 /64), claimed when Start is pressed, or when a solve of today's puzzle the server had not seen comes in with an account. A play is also left out if it was begun before the server knew of it, finished more than an hour after its day, or took under 10 seconds. A guest is shown as Guest; a signed-in player by the name they confirmed.
- The server plays the ten cards through again before it takes a finish. It cannot prove take-backs, checks or that nobody helped.

### Guided first game

Offered once on the landing screen ("New here? Play a guided game"; starting it or **No thanks** ends the offer). It is a solitaire game on a short deck (2 to 41, hand 6) with one fixed shuffle, whose first hand holds a backward 10. A coach panel above the hand explains the moment (the four piles, the backward 10 when one is in hand, how turns work at a table, the empty draw pile, the win) and suggests the next move. The suggestion comes from the written strategy, which wins this deal, so following the coach always wins. Any other legal move is allowed; the coach remarks on it. The game counts for nothing in the statistics or badges, except the **Graduate** badge for winning it.

### Game score (0 to 100)

Every finished game has a score. A win scores 100. A loss scores `floor(99 × (cards played ÷ cards in the deck)³)`, so the last cards count most: with 98 cards, 49 left scores 12, 10 left 71, 3 left 90 and 1 left 96. Cards left in hands and in the draw pile count the same. An abandoned game has no score. The end screens show it, and the profile shows the best score, the average of the last 10 and a line of the last 20.

---

### Pile Reactions (Multiplayer Only)

During other players' turns, non-active players can mark their preferences for each foundation pile to help coordinate team play.

**How it works**:
1. Click your reaction slot above or below any pile (only available when it is NOT your turn)
2. Cycles: **None** → **Like** (👍) → **Love** (❤️) → **Really Love** (🔥) → **None**
3. Your own marks (hand reactions and auto-marks) stay up through YOUR turn, as a reminder to you, except that playing a card on a pile takes down your mark on that pile at once (it has done its job); with auto-mark on, that pile is marked again straight away from the cards you still hold, so the mark shows whether you have another good card for it. When your turn is over, your hand reactions clear; your auto-marks are brought up to date: a pile you played on is re-marked from your new cards.
4. All players see everyone's reactions in real time
5. Robots mark piles themselves after every play (see Robots); a mark means "I hold a great card for this pile", and a mark is only worth acting on while it is current
6. A mark placed by hand is credited (the Called It badge) for each play a teammate makes on that pile while the mark is up. Auto-mark and robot marks earn no credit, and an undo takes the credit back. A robot counts as a teammate, so a robot that plays on a pile a person marked by hand gives that person the credit, because the robots read the marks

**Player slot positions**:
- Top row, above each card: Players 1–3 (by join order)
- Bottom row, below each card: Players 4–6 (by join order)

### Pile Arrows (per player, default on)

When the player's own *Pile arrows* setting is on (default; kept on the device as `upndown.arrows.v1`, so each player chooses for themselves), each foundation pile shows one arrow on each side of its card: up for an ascending pile, down for a descending pile. The direction is carried by the arrow shape, not by color. The arrows stay visible; they do not fade.

- The pile's text tag ("Ascending"/"Descending") and its rule hint (for example "<100 or 110") are no longer shown on screen. The pile's name is still announced to screen readers.
- The backward-ten rule is not shown on screen. Players learn it from play.
- Turning the setting off hides the arrows for that player only (it is on the **My settings** tab).

---

## Implementation Details

### Technology Stack
- **Frontend**: React with TypeScript, Vite
- **Backend**: Node.js with Express
- **Real-time**: Socket.IO for multiplayer synchronisation
- **State storage**: In-memory (`Map<string, GameRoom>`) with TTL-based orphan reaping; where a database is configured, games being played are also saved to it (`apps/server/src/live/`) so they survive a restart, kept up to a week
- **Styling**: CSS with dark theme

### Monorepo Layout
```
packages/
  engine/          Pure game-logic functions (playCard, endTurn, …)
  shared-types/    TypeScript interfaces + Zod schemas shared by client & server
apps/
  client/          React + Vite frontend (App.tsx)
  server/          Express + Socket.IO backend (index.ts, game-manager.ts)
tests/e2e/         Playwright smoke tests
```

### Game State Management

#### Server (Single Source of Truth)
```typescript
interface GameState {
  gameId: string;
  hostId: string;
  players: Player[];
  foundationPiles: FoundationPile[];
  drawPile: Card[];
  currentPlayerIndex: number;
  gamePhase: 'lobby' | 'playing' | 'won' | 'lost';
  cardsPlayedThisTurn: number;
  statistics: GameStatistics;
  settings: GameSettings;
  isSolitaire: boolean;
  consecutiveSkips?: number;               // skips in a row; a full round ends the game as a loss
  lastTurnPlays?: Record<string, Card[]>;  // each player's cards on their last turn (public)
  turnPlays?: Card[];                      // cards played so far this turn
  reconnection?: ReconnectionView;         // per-viewer, filled in by the server only
}
```

#### Player State
```typescript
interface Player {
  id: string;
  name: string;
  hand: Card[];
  isHost: boolean;
  color?: PlayerColor;   // 'red' | 'orange' | 'green' | 'cyan' | 'purple' | 'pink'
  robot?: boolean;       // a seat the server plays
  autoMarks?: ReactionType[];  // auto-mark levels chosen; absent means none
}
```

#### Foundation Pile State
```typescript
interface FoundationPile {
  id: number;
  type: 'ascending' | 'descending';
  topCard: Card;   // Only the top card is stored; history is not kept
}
```

#### Game Settings
```typescript
interface GameSettings {
  minCardValue: number;      // Default: 2
  maxCardValue: number;      // Default: 99
  handSize: number;          // Default: 7  (UI range 5–11)
  minPlayers: number;        // Fixed at 2 (multiplayer); not shown in the settings UI
  maxPlayers: number;        // Default: 6  (multiplayer)
  minCardsPerTurn: number;   // Default: 2  (range 1–3)
  autoRefillHand: boolean;   // Default: false (multiplayer), true (solitaire)
  allowUndo: boolean;        // Default: false
  privateGame: boolean;      // Default: false
  allowCardLookup: boolean;  // Default: false. Old switch for the card seeker; read as `unlimited` when cheatLimits is absent
  cheatLimits?: Record<'lookup' | 'skip' | 'trade' | 'hint', 'off' | 'once' | 'unlimited'> & { nas?: …; monty?: … };  // Default: all off
  robotPauseMs?: number;     // Default: 800 (choices 100, 400, 800, 1500, 3000); the pause before each robot step
}
```

### Move Validation

The `isValidPlay()` function (in `packages/engine/src/rules.ts`) validates all card plays:

```typescript
function isValidPlay(card: Card, pile: FoundationPile): boolean {
  const top = pile.topCard.value;
  if (pile.type === 'ascending') {
    return card.value > top || card.value === top - 10;
  }
  return card.value < top || card.value === top + 10;
}
```

### Communication Flow

```
Client  ──emit event──►  Server
                         │  validates move
                         │  updates in-memory state
                         ▼
                      ack callback ──► requesting client
                      game:updated  ──► all clients in room (each gets its own view)
```

**Hidden information:** every `game:updated` and every ack carries a per-recipient view. A player receives their own hand in full. Other players' hands and the draw pile are sent as same-length placeholder cards (`value: 0`), so counts are visible but cards are not. The card seeker, the Nas check and The Full Monty are answered by the server in the asker's ack only.

**Rejoin ownership:** `game:create`, `game:join` and `game:rejoin` acks return a per-seat `rejoinToken`. `game:rejoin` requires `{ gameId, previousPlayerId, rejoinToken }`, rotates the token on success, and removes the old socket from the room. The token is never part of broadcast state. A refused rejoin says why in `reason`: `kicked` when the host removed the seat, `gone` for anything else (the game is no longer kept, a wrong token, or the seat already taken back). A failure with no reason may be retried.

**All clients**:
1. Receive updated `GameState`
2. React re-renders derive all UI from the new state

### Rate Limiting

All Socket.IO events are rate-limited per socket ID using a sliding-window counter:

| Event                | Limit | Window  |
|----------------------|-------|---------|
| `game:create`        | 5     | 60 s    |
| `game:join`          | 10    | 10 s    |
| `game:rejoin`        | 5     | 30 s    |
| `game:rejoinMine`    | 10    | 30 s    |
| `game:mySeats`       | 10    | 30 s    |
| `game:playAgain`     | 10    | 30 s    |
| `game:lookup`        | 20    | 10 s    |
| `game:listJoinable`  | 30    | 10 s    |
| `game:start`         | 10    | 30 s    |
| `game:playCard`      | 60    | 10 s    |
| `game:createInvite`  | 10    | 30 s    |
| `game:requestJoin`   | 5     | 30 s    |
| `game:resolveJoin`   | 20    | 10 s    |
| `game:addRobot`      | 10    | 10 s    |
| `game:removeRobot`   | 10    | 10 s    |
| `game:skip`          | 10    | 10 s    |
| `game:trade`         | 10    | 10 s    |
| `game:hint`          | 20    | 10 s    |
| `game:setAutoMark`   | 10    | 10 s    |
| `game:endTurn`       | 30    | 10 s    |
| `game:undoPlay`      | 30    | 10 s    |
| `game:endGame`       | 10    | 30 s    |
| `game:updateSettings`| 20    | 10 s    |
| `game:leave`         | 10    | 30 s    |
| `game:kickPlayer`    | 10    | 10 s    |
| `game:setReaction`   | 20    | 10 s    |
| `game:cardLookup`    | 10    | 10 s    |
| `game:fullMonty`     | 10    | 10 s    |

Limits are per socket. Some events are also limited per client IP, because reconnecting resets a socket's bucket and the game id is the only secret for private games: `game:lookup` 60 and `game:join` 30 per 10 s, `game:requestJoin` 20 per 30 s, `game:create` 10 per 10 minutes. `POST /api/seat-check` is limited to 60 a minute per IP.

### Statistics Tracking

**Tracked per player**:
- **Cards Played**: Total count
- **Total Movement**: Net progress of the piles: each play adds how far it moved the pile in its own direction, so a backward 10 subtracts 10. The team total equals the sum of how far each pile ended from its start.
- **Special Plays**: Count of backward-10 moves
- **Cheats Used**: skips, trades, card lookups and hints, counted per player and shown on the end screen (a Nas check or a Full Monty counts as a card lookup; the old Nas swap count is read as trades)
- **Lifelines** (`lifelines`): backward 10s played when no card in the hand had a normal play. An undo takes one back, like the other per-play counts. The end screen names who had the most.
- **Marks followed** (`markFollows`): one for each play by a teammate on a pile this player had marked by hand while the mark was up. An undo takes it back. The end screen names who had the most.
- **Undos** (`undosUsed`) and **pile marks placed** (`marksPlaced`): counted per player and not refunded by an undo. They feed the profile badges, not the end screen. A mark is counted when it is placed or changed to a reaction, not when it is cleared.

**Aggregate** (in `GameStatistics`):
- `turns`: Total turns completed
- `startedAtMs` / `endedAtMs`: Wall-clock timestamps
- `finishedById`: the player whose card play won the game. Set only by a winning play (never by ending a turn or a removal), and left unset for a loss. It follows the seat if the player reconnects under a new id.

---

## Strategic Elements

### General Strategy
1. **Save middle values (40–60)**: Most flexible for either pile type
2. **Play extremes early**: Very high (90+) and low (10−) cards have fewer opportunities
3. **Avoid pile convergence**: Don't let ascending and descending piles meet in the middle
4. **Coordinate**: In multiplayer, consider what opportunities you leave for the next player

### Using Backward-10 Effectively
- Don't waste early — save for stuck situations
- Use to create gaps for other players' cards
- Essential when piles are close together (e.g., ascending at 55, descending at 56)

### Common Mistakes
- Playing all middle values too early
- Forgetting about backward-10 when stuck
- Not checking draw pile count (affects minimum requirement)
- Letting piles converge in the middle range

---

## User Interface

### Visual Design
**Color scheme** (light by default; a dark theme follows the system setting, `prefers-color-scheme`):
- Background: `#d9ecff` (light blue)
- Accent: `#1ea8ff` (blue)
- Ascending piles: teal green (`#84dcc6`)
- Descending piles: coral (`#f28482`)
- Text: `#102033` (dark navy), muted `#4e6480`
- Cards and the top-card face stay light in both themes

### Interactive Elements
- **Card selection**: Click to select; highlights valid piles in real time
- **Valid piles**: Highlighted when a card is selected and a legal play exists
- **Backward-10 flash**: Golden flash animation + floating "🔥 -10! 🔥" (ascending) or "🔥 +10! 🔥" (descending) label, or "🔥 Lifeline! 🔥" for a lifeline. Robots' backward 10s flash for everyone too
- **Turn indicator**: Dot strip showing turn order and distance ("Your turn in 2")
- **Draw pile counter**: Live remaining-card count

### Game Screens
1. **Landing**: Mode selection (Solitaire / Multiplayer)
2. **Multiplayer lobby**: Player setup, settings, game creation/joining
3. **Game Board**: Foundation piles, player hands, turn controls
4. **Statistics Modal**: End-game stats with player breakdown
5. **How to Play**: `how-to-play.html` (static, served from `apps/client/public/`)

---

## Testing

### Unit / Integration Tests
- `packages/engine/test/` — pure game-logic tests (Vitest)
- `packages/shared-types/test/` — Zod schema tests (Vitest)
- `apps/server/test/` — GameManager unit + Socket.IO integration tests (Vitest)
- `apps/client/src/*.test.tsx` — React component tests (Vitest + jsdom + Testing Library)

### End-to-End Tests
- `tests/e2e/` — Playwright smoke tests

---

## Documentation

See also:
- [README.md](./README.md) — Project overview and setup
- [requirements.md](./requirements.md) — Detailed requirements and feature status
- [GETTING_STARTED.md](./GETTING_STARTED.md) — Local dev setup
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Production deployment guide
- [FUTURE_IMPROVEMENTS.md](./FUTURE_IMPROVEMENTS.md) — Planned enhancements
- [apps/client/public/how-to-play.html](./apps/client/public/how-to-play.html) — Player-facing guide

---

**Last Updated**: 2026-12-21
**Version**: Current implementation (post-v1 refactor)
**Status**: Accurate — update whenever interfaces or defaults change
