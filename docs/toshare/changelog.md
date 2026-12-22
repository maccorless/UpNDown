Created: 09-Nov-2026 19:09 CST

# Changelog

## Week of 2026-12-20

| Date | ID | Change |
|------|----|--------|
| 2026-12-22 | — | Fix: rules the host changes in the waiting room (such as wild cards) are remembered for their next table; before, they lasted for that table only |
| 2026-12-22 | — | Feat: on your turn, a card you can play right now as a backward 10 has flames on it; cards 10 apart are linked by shading alone (the arcs are gone) |
| 2026-12-22 | — | Fix: after a game ends and the results are closed, the board offers Results/play again and Leave table, and the Victory banner can be hidden by tap (it needed Escape) |
| 2026-12-22 | — | Fix: Settings shows Save game rules on the My settings tab too when the rules have changes, and says My settings save as you change them |
| 2026-12-22 | — | Feat: playing the last card in your hand ends your turn; an auto-mark on the pile you play on is refreshed at once from the cards you still hold |
| 2026-12-21 | — | Feat: cards 10 apart in your hand are linked: each run of two or more has its own color and an arc joining the cards |
| 2026-12-21 | — | Feat: playing a card on a pile takes down your own mark on that pile at once; your other marks still stay until your turn is over |
| 2026-12-21 | — | Security (Cloudflare security-audit run): engine.io 6.6.13 and ws 8.23 (a reset websocket upgrade could stop the server; an upgrade error listener as well); server-wide backstop on per-address rate limits (a padded X-Forwarded-For chose the address); time-zone cache bounded; saved seats tied to their account and cleared at sign-out; Daily Deal scores worked out on the server from replayed plays; one refusal for games a caller is not seated in; deals and trades shuffled with crypto random; filelock 4.7 in the training tools |
| 2026-12-21 | — | Feat: guided first game, offered once on the landing screen: a short fixed deal with a coach that explains each step and suggests the next move. Counts for nothing but the new Graduate badge |
| 2026-12-21 | — | Feat: Daily Deal, one solitaire deal a day, the same for everyone: Normal settings, no undo or cheats, one try. Shows the score, days in a row, the share of signed-in players beaten (no names), and Copy result |
| 2026-12-21 | — | Feat: every finished game scores 0 to 100 (a win is 100; a loss on a curve where the last cards count most), on the end screens and in the profile (best, average of the last 10, last 20) |
| 2026-12-21 | — | Feat: wild cards, 0 to 4 per deck (Fine-tune the deal). A wild card goes on any pile as a backward 10; its star face turns into the number it became |
| 2026-12-21 | — | Feat: Patterns on piles (My settings, on by default): stripes on the down piles, so they do not rely on colour |
| 2026-12-21 | — | Feat: Silent table, a table setting with no marks on the piles at all |
| 2026-12-21 | — | Feat: the Undo setting is Off, Once or Unlimited; solitaire follows it too (Unlimited by default) |
| 2026-12-21 | — | Feat: everyone is told when the draw pile reaches 10 cards and when it is empty |
| 2026-12-21 | — | Chore: every table nobody is connected to is kept 7 days; when the server is full, the one left alone longest makes room. A guest's saved seat lasts 7 days. The logo is on How to Play and in Settings |
| 2026-12-20 | — | Feat: auto-mark is three boxes, Like, Love and Really love, each with a blue i that explains its rule; the old single switch becomes all three ticked. Only really loves are announced to the table ("Ann really loves pile 3"), and only for people. Auto-mark choices, pile arrows and the account's settings sync with the account when signed in |

## Week of 2026-11-23

| Date | ID | Change |
|------|----|--------|
| 2026-11-25 | — | Fix: a game started and left before any card was played is not counted as abandoned, for a guest or a signed-in player
| 2026-11-25 | — | Feat: a new badge after a game floats up the screen for eight seconds (was five); tapping it opens the Achievements tab
| 2026-11-25 | — | Feat: the Achievements tab shows what the last finished game did: a progress value it moved is struck through beside the new one (40 then 45 of 50), and a badge it changed is marked
| 2026-11-24 | — | Feat: The Full Monty is a ten by ten grid, so a card and the one ten above or below it share a column; your own hand is violet, other players' hands amber, and the cards on top of the piles are hatched
| 2026-11-24 | — | Feat: next to each robot, the cards it played on its last turn (or "skipped"), so the quick robot plays can be followed. Public state, kept until its next turn
| 2026-11-24 | — | Fix: the Change to Multiplayer and Change to Solitaire buttons switch the mode; they used to go back to the choice of mode |
| 2026-11-24 | — | Feat: the solitaire setup screen lists your own settings (sound effects, pile arrows), and the multiplayer start screen lists the table settings and yours |
| 2026-11-24 | — | Feat: after a game ends, any player still at the table can press Play Again (it was host only); the lobby's Start stays the host's |
| 2026-11-24 | — | Fix: a refused rejoin says the game is gone, and only a seat the host removed reads as a kick; the front page offers a saved seat only while the server still holds it |
| 2026-11-24 | — | Chore: The full Monty is named The Full Monty; the Lifeline thresholds are 1, 3 and 10 (were 1, 5 and 20) |
| 2026-11-24 | — | Chore: the old per-game Nas state is removed from games; the strategy guide describes the solitaire default as Easy; .codegraph/ is ignored by git |
| 2026-11-24 | — | Feat: every cheat with a key now has one in Settings, and Hint (Ctrl/Cmd-Shift-H) and The Full Monty (Ctrl/Cmd-Shift-M) have keys. They take Shift because Cmd-H hides and Cmd-M minimises the window on a Mac |
| 2026-11-24 | — | Feat: The Full Monty, a cheat that shows every card from 1 to 100 in one grid: in the draw pile, in a hand, or played, with cards outside the game grayed out. Off, once or unlimited in Settings; in solitaire too. Only the one asking sees it; the others are told one was used |
| 2026-11-24 | — | Fix: the card seeker says a card that is not one of the game's cards (for example 65 in a game of 2 to 59) is outside the game, instead of "played". It is not counted as a use |
| 2026-11-24 | — | Fix: two players named Nas both have the Nas check (the second is renamed Nas-1 by the server, and is still recognised). The Nas check tells nobody when it is used |
| 2026-11-24 | — | Feat: the Nas check, a card check for a player named Nas (any capitals). No Settings row: on, unlimited, whenever the game has another cheat on. Ctrl/Cmd-Shift-K opens it. Multiplayer only: solitaire has no player name |
| 2026-11-23 | — | Feat: a game where every person is signed in is kept for 7 days after its last move (a guest's game still goes after 30 minutes), so a group can play across days. Robots no longer end such a game when everyone has gone. A signed-in seat is remembered in the browser for 7 days, and the saved copy of a game is kept as long as the game |
| 2026-11-23 | — | Fix: a game in progress can be rejoined from the Multiplayer screen. The Rejoin offer was only on the front page, as a small link, and clicking it on the Multiplayer screen did nothing, since a rejoin was only sent when the connection opened. Now a prominent Rejoin button shows on both screens and clicking it takes the seat back |
| 2026-11-23 | — | Feat: solitaire's default is now Easy (cards 2 to 59, hand of 8, one card a turn). Measured with the strategy over 2,000 games: Easy won 100%, Normal 5.0%, Hard 0.5%. Normal and Hard stay one choice away, and the training benchmark stays on Normal |
| 2026-11-23 | — | Feat: Lifeline badge: a backward 10 played when no card in the hand had a normal play. Bronze 1, Silver 3, Gold 10 (the strategy plays about 0.04 a player a game at four players, 0.2 at normal solitaire, none at Easy) |
| 2026-11-23 | — | Feat: Called It badge: a teammate plays on a pile you marked by hand. Auto-mark and robot marks earn nothing, and an undo takes the credit back. Thresholds 1, 10, 50 are a judgment, not measured |
| 2026-11-23 | — | Feat: the flash on a lifeline says "Lifeline!", and robots' backward 10s flash for everyone (before, they did not) |
| 2026-11-23 | — | Feat: the end screen names who found the most lifelines and who had the most marks followed |
| 2026-11-23 | — | Feat: result rows store lifelines and marks followed (migration 006 adds two nullable columns; older rows read as unknown) |
| 2026-11-23 | — | Feat: the Cheats section of Settings says how to open the cheat panel on a phone |
| 2026-11-23 | — | Fix: Frequent Flyer's blurb now says net progress, with a backward 10 taking ten away, which is what the badge already counted |
| 2026-11-23 | — | Chore: Peek at Hand dropped from the backlog (hidden hands are the cooperative game's core tension) |
| 2026-11-23 | — | Chore: the simulator has Trivial and Hard solitaire tables and reports lifelines per player per game |

## Week of 2026-11-16

| Date | ID | Change |
|------|----|--------|
| 2026-11-22 | — | Change: Change name is on the profile page only, to the right of "Your profile"; the link is removed from the landing page |
| 2026-11-22 | — | Feat: a signed-in player changes their name from the profile page (a Change name link to the right of "Your profile"); the link on the landing page is gone. A guest's name is still the one typed in the multiplayer lobby |
| 2026-11-22 | — | Feat: the host can set the pause before each robot play in the table settings (new Robots section: 0.1, 0.4, 0.8, 1.5 or 3 seconds, each plus up to as much again at random; 0.8 is the old behaviour and the default). A table of robots alone keeps its short pause. Other players see the choice in the read-only summary |
| 2026-11-21 | audit-5 | Chore: moved the socket connection and its listeners out of App.tsx into useGameSocket (App.tsx now about 1,640 lines), no behaviour change |
| 2026-11-21 | audit-5 | Chore: moved the multiplayer lobby screens and the five confirmation modals out of App.tsx (now about 1,770 lines), no behaviour change |
| 2026-11-21 | audit-5 | Chore: moved GameBoard, URL and storage helpers and three small hooks out of App.tsx (2,705 to about 2,080 lines), no behaviour change |
| 2026-11-21 | audit-6,7 | Chore: removed unused plan documents, mockups and an empty file; pinned the Docker base image by digest |
| 2026-11-21 | audit-3,4 | Fix: other players no longer receive your auto-mark choice; removed the unused game-level showArrows setting |
| 2026-11-21 | audit-1,2 | Fix: one address can no longer fill the server with rooms (per-IP create limit), and a lobby idle for an hour is removed even with a tab open |
| 2026-11-21 | — | Feat: Settings is rebuilt around who each setting affects. Two tabs: Game rules (everyone at the table, set by the host before the game starts, one "Save game rules" button) and My settings (only you, applied at once, remembered on this device). Game rules is ordered as a new player asks: pick a difficulty (cards that state their numbers), fine-tune the deal if you want, who can play, then cheats (now always visible, not folded away). Pile arrows moved from a host setting to a personal one, so each player chooses for themselves. Auto-mark piles is no longer a cheat: it is a plain on/off in My settings, with no "once", nothing counted and nobody told, applying at tables only |
| 2026-11-21 | — | Feat: new cheat, Auto-mark piles (tables only, not solitaire): a switch in the Cheats panel that has the server mark every pile for you, like, love or really love, by the same rule the robots use, while others are on turn. Set Off, Once or Unlimited in Settings like the other cheats; switching it on is counted and announced, switching it off takes your marks down |
| 2026-11-20 | — | Fix: Google sign-in worked for no one since 1.51: the sign-in state cookie was made SameSite=Strict, and a browser does not send a Strict cookie when Google sends it back to the site, so the server refused every return ("missing or invalid state cookie") and the page said "Sign-in did not work". The state cookie is Lax again, as the design says; the session cookie stays Strict |
| 2026-11-19 | — | Feat: hints now come from a network trained with the pair rule (a8). On 3,000 paired solitaire deals of normal rules it scores 70.3 (wins 9.4%), against 58.0 (1.9%) for the earlier hint network and 62.0 (4.9%) for the written strategy; with two and four players it scores 95.0 and 99.1 with robot partners (earlier: 88.4 and 97.2) |
| 2026-11-19 | — | Feat: robots now play with a network trained with the pair rule (b6). On 3,000 paired deals of normal rules it beats the written strategy by +14.5 (2 players, all-robot seats) and +9.0 (4 players), and scores above the previous network (2 players 97.3 vs 95.4, 4 players 99.8 vs 99.6). The model file records `pairRule`, and the robot brain and the client pass it to the network's input. Hints still use the earlier network until one is trained with the rule |
| 2026-11-18 | — | Feat: the written strategy (hint fallback, robots' fallback) now follows the pair rule: with a card and the card ten below it in hand, play the climb to the higher one first and the lower one last as a backward 10. Worth +11 in solitaire, +6.8 with two players and +2.2 with four on the same deals. The trained robots and hints are unchanged until a network is trained with the rule |
| 2026-11-18 | — | Fix: on large hands the numbers on the cards no longer overlap where the screen has room (the hand fan adapts to the width of the row and the card size, and cards get a little narrower on phones). Where an 11 card hand cannot fit on the smallest phones, hovering (or selecting) a card brings it to the top so its number can be read |
| 2026-11-18 | — | Feat: the board now says in words when your turn has started (a banner over your hand, "Your turn: play at least N cards", and a highlighted hand), not only by sound and the tab title |
| 2026-11-18 | — | Fix: once a game is won or lost there is no End Game button to press (it was host-only and the game was already over); a Results button brings back the results with Play Again and Back to Lobby |
| 2026-11-18 | — | Fix: the robot pause is documented and tested as after each robot step (every card and the end of turn), not once per turn |
| 2026-11-18 | — | Fix: a host alone in a new lobby can save settings again (the server refused them because the room was below the minimum player count; starting a game still enforces it), and a refused save is now told inside the Settings dialog instead of behind it |
| 2026-11-17 | — | Feat: a Profile page for everyone, with Statistics and Achievements tabs. Guests keep their finished games in the browser; a banner says plainly that the profile lives only there and is lost if the browser data is cleared, with a Sign in with Google button. Signed-in players see the same page computed from their account. 34 badges with Bronze, Silver and Gold, a few secret ones, and toasts after the result screen |
| 2026-11-17 | — | Feat: signing in with games on the device offers to add them to the account, in small batches, with nothing deleted from the device until the server has it; games that cannot be added stay on the device. A signed-in solitaire game that cannot be sent (offline, throttled) waits on the device and is sent when the connection returns |
| 2026-11-17 | — | Fix: signed-in solitaire results were stored with zero skips, trades, lookups and hints (only the old card-swap count was sent). They now report every cheat kind and undos. Earlier rows cannot be repaired |
| 2026-11-17 | — | Feat: game statistics count undos and pile marks per player, and record which player's card play won the game; the player view carries the game's run id |
| 2026-11-17 | — | Fix: robot reaction thresholds recalibrated: really love is now a backward 10 only (not within 3%); love is within ~2 steps (was 5); like is within ~10 steps (was 11). Strategy guide, How to Play, requirements.md and engine tests updated to match |
| 2026-11-17 | — | Fix: 10 auth hardening fixes from security audit: SameSite=Strict on all cookies, __Host- prefix for OAuth state cookie with Path=/, sliding-window rate limiter, backslash/control-char filter on legacy-host redirect, card lookup bounds tightened to game range (2-99), rejoin token cleared on kick, session cookie refreshed on all authenticated endpoints, npm ci + npm audit in CI |

## Week of 2026-11-09

| Date | ID | Change |
|------|----|--------|
| 2026-11-17 | — | Feat: new robots (retrained under a cleaner mark language) that score 0.1 to 0.5 points higher than the old ones at 2 and 4 players and mark piles the same way a person can: really love only for a backward 10, love for a card within 2 steps of the top, like within 10 steps (it was 3% / 6% / 12% of the deck). How to Play, the guide and the robots agree |
| 2026-11-17 | — | Feat: a configurable pause before every robot plays, so people and other robots can react first: 0.8 to 1.6 seconds with a person at the table (as before), 150 ms at a table of robots only; set with ROBOT_PAUSE_MS, ROBOT_PAUSE_JITTER_MS and ROBOT_PAUSE_ROBOTS_ONLY_MS. The robot reads the marks at the moment it plays |
| 2026-11-17 | — | Fix: the players list beside the board was cut off. It now grows with the window (a quarter of its width, between 220 and 360 pixels), names and card counts wrap instead of being clipped, and in a short window it fills the height beside the board instead of showing one line |
| 2026-11-17 | — | Feat: robots are named after famous mathematicians (Euler, Noether, Turing and so on) instead of Robot 1, Robot 2, a different name each game and never the same twice at a table |
| 2026-11-17 | — | Feat: choosing Solitaire no longer deals a game at once. It opens a step that shows the settings (cards, hand size, cheats) with Start Solitaire and Change settings, since settings are fixed once a game starts; the end-of-game screen has Change settings too |
| 2026-11-17 | — | Feat: robots now play with a trained network (clearly stronger than the old strategy: about 10 to 16 points better in simulated games at two and four players) and show honest reactions after every play, using the rule on the How to Play page. Feat: hints come with up to three reasons you can check (the size of the move, a backward 10, which cards can follow, what a teammate marked), from a network that sees only what you see; in solitaire it needs the model file once and falls back to the old hint offline. `ROBOT_BRAIN=heuristic` and `HINT_BRAIN=heuristic` switch them off |
| 2026-11-16 | — | Feat: How to Play has a quick start and pictures of the real screens (made again with one command), and describes cheats, robots, joining a game in progress and getting back to a game. Fix: the "saving unavailable" notice no longer stretches over the game board. Tooling: a local tool plays whole games to measure and tune the hint and robot strategy |
| 2026-11-16 | — | Feat: joining a game in progress by invitation. The host's Invite button makes a single-use link; the person who opens it asks to join, the host says yes or no, and on a yes they are dealt a hand from the bottom of the draw pile at any time, with every other hand and pile unchanged |
| 2026-11-16 | — | Feat: robots. The host can add robots to a multiplayer lobby (they count toward the player limits) and the server plays them with the same strategy as hints, only while a person is at the table. A game with robots and nobody left ends after 90 seconds |
| 2026-11-16 | — | Feat: hints. Turn on the Hint cheat in Settings (off, once or unlimited) and it suggests the best play from what you can see, lighting up the card and the pile and saying it in words. Counted in the statistics, private to you, and works in solitaire with no connection |
| 2026-11-16 | — | Feat: games in progress survive a server restart or deploy (saved to the database where one is connected). Players take their seat back from the home page, or by opening Multiplayer when signed in, and an account with several games is asked which. The page says when saving is unavailable, and the server keeps trying to reach a database that was down at start |
| 2026-11-15 | — | Feat: cheats. A cheats panel (double tap the logo, or the Cheats button), card seeker, skip and trade, each off, once per game or unlimited, set in Settings under Cheat codes. Other players are told when a cheat is used, and a card lookup is now private to the asker. Cheat use shows on the end screen and is stored with results. Replaces the Nas swap |
| 2026-11-15 | — | Feat: groundwork for cheats: per-game cheat limits (off, once, unlimited), per-player counters for skips, trades, lookups and hints, and four new columns on stored results. Feat: the How to Play page opens with a one-minute quick start |
| 2026-11-15 | — | Feat: hands of up to 11 cards (the deck is checked, so a table never gets uneven hands, and a hand of 11 fits a phone screen). Fix: the up and down arrows on the foundation piles sit midway between the card and the pile edge |
| 2026-11-15 | — | Fix: privacy page now describes the planned database saving of games in progress (what is kept, 24 hour limit, hashed rejoin tokens) and the 30 minute limit that applies today |
| 2026-11-17 | — | Feat: a signed-in account can no longer take two seats in one game; two different accounts in two tabs still can |
| 2026-11-17 | — | Feat: several tabs in one browser. A new tab always starts a fresh solitaire or multiplayer game, and saved solitaire games and seats no longer overwrite each other. The home page lists every saved solitaire game and every game in progress that no other tab has open, to continue, discard or rejoin. Starting a solitaire game no longer discards a saved one |
| 2026-11-16 | — | Feat: the home page shows "Rejoin game ABC123" next to Multiplayer when this browser still has a seat in a game being played; the seat is no longer taken back automatically |
| 2026-11-16 | — | Feat: coming back to a live game after the browser was closed. The seat is kept in the browser and taken back on its own when the page opens again; signed-in players are put back by account (including from another device) when they open multiplayer. A refused rejoin now says whether the seat is gone or the refusal is temporary |
| 2026-11-15 | — | Fix: privacy page now says the application does not log IP addresses, names Railway and Cloudflare as the parties that may, states how long data and sessions are kept, and covers games recorded as left when a player is removed |
| 2026-11-15 | — | Feat: dropped connections in a live game. After 10 seconds the others are told who is reconnecting; after 90 seconds the host can kick them or keep waiting; if the host is gone, the next available player can kick the old host and take over as host. A kick in a live game counts as a quit for the kicked player, and hands are topped up and the game re-checked after a kick |
| 2026-11-15 | — | Feat: a connection is in one game at a time: starting or joining another leaves a lobby or finished game it was still in, and is refused with a clear message while a game is being played. At most 500 rooms exist at once, the lobby list shows the 50 newest, and a signed-in account can save at most 5,000 solitaire games |
| 2026-11-15 | — | Fix: security updates to the server's dependencies: Express 4.22.3 and Socket.IO 4.8.3 with the patched ws, engine.io, socket.io-parser, body-parser, qs, path-to-regexp and proxy-addr. Production advisories drop from 10 to 1 (zod, which needs a major upgrade, left for later) |
| 2026-11-15 | — | Fix: hardening from an independent review: a solitaire game left open for weeks no longer fails to save (the stored length is capped at 24 days); names taken into a game are cleaned of control and bidirectional characters; unknown API paths answer a JSON 404 instead of the page; responses carry basic security headers; a stuck database cannot hold up new connections (they join as guests after 1.5 s); socket messages are limited to 16 KB; a card lookup no longer logs the card or its result; the Google client secret files are excluded from container builds |
| 2026-11-15 | — | Fix: the per-address rate limits could be dodged by sending your own X-Forwarded-For when fewer proxies were in front of the server than expected (the direct platform address). The connection itself is used in that case. One shared function now does this for both sockets and web routes |
| 2026-11-15 | — | Fix: opening the lobby list could delete a started game whose players had all dropped at once, so nobody could rejoin it and no result was written. Only the timed cleanup removes rooms now (5 minutes for an empty lobby, 30 for a game). A room's reactions are also freed when its last player leaves |
| 2026-11-14 | — | Change: the client's IP address is no longer written to the application log (it was recorded once per socket connection). It is still used, in memory only, for rate limits |
| 2026-11-14 | — | Feat: solitaire saves your game on this device: leave mid-game and the landing offers "Continue solitaire" (cards left, when it was saved) with your exact hand, piles and undo history. Starting over asks first. The save is removed when you win, lose or press End Game, and never leaves your browser |
| 2026-11-14 | — | Feat: solitaire needs no connection. The only things it ever sends are sign-in and, when a signed-in player finishes a game, its result, saved to their history once ("Saved to your history.", or Try again if it could not be sent). Guests and games ended early send nothing |
| 2026-11-14 | — | Docs: privacy page now has a "Games in progress" section: what is kept while a game runs (names, hands, piles, settings, turn, rejoin tokens, which account holds a seat), that it is in memory today and may move to the database, when it is deleted, and that there is no move-by-move record |
| 2026-11-14 | — | Feat: signed-in players' multiplayer games are recorded (win or loss, or an abandoned game for the host who ends a live one) with their own counters, game length and settings. Guests are not recorded. Recording never slows or breaks play, never writes a game twice, and a redeploy waits up to 5 seconds for writes in flight |
| 2026-11-14 | — | Feat: first sign-in asks for your player name ("Input your player name or accept a random one"): editable field, shuffle for another random name, a preview of how others will see you, Continue. Existing accounts are asked once; "Change name" on the landing reopens it |
| 2026-11-14 | — | Feat: new landing screen: big Up/Down wordmark in pile colours, tagline, two mode cards showing a pile of numbers, and a sign-in strip that says why to sign in. Entrance plays once per page load, never under reduced motion |
| 2026-11-14 | — | Fix: at 320px the multiplayer header clipped the Settings button; the header now wraps. Also: buttons use the page font, placeholder text meets contrast, How to Play looks like a control, the join-screen Join button is the primary action, the public games list has an accessible name, and the name field says it is a name to browsers |
| 2026-11-14 | — | Fix: an invite link no longer joins a first-time visitor under a name they never saw; they get the join screen with the name filled in. Typing a name no longer joins the game on the first letter |
| 2026-11-14 | — | Feat: new players get a random president name ("Donald Washington"); in a game it shows as "Donald W". Players can type their own |
| 2026-11-14 | — | Feat: in multiplayer a name already taken in the game gets -1, -2 and so on, compared as shown and ignoring case |
| 2026-11-14 | — | Feat: signed-in players keep their name, solitaire and multiplayer settings and sounds on the account, synced across devices (PUT /api/me/settings, 30 saves a minute per user) |
| 2026-11-14 | — | Feat: the Settings button is iced over, with frost and icicles, whenever settings are view only |
| 2026-11-14 | — | Feat: optional Google sign-in (phase 2): "Continue with Google" card on the landing screen, a profile menu with Sign out (locked while in a game), 90-day remembered login, server-side sessions, rate-limited sign-in routes, and the signed-in user attached to the socket. Guests are unchanged. Old-address redirect is built but stays off until LEGACY_HOST is set |
| 2026-11-14 | — | Feat: login groundwork (phase 1, no visible change): Postgres connection, schema migrations for users, sessions and game results, and GET /api/auth/config. Login stays off unless all five settings are present and the database answers; the game never depends on it |
| 2026-11-14 | — | Feat: privacy policy (privacy.html) and terms of service (tos.html) pages, needed for the Google consent screen; .gitignore now excludes Google OAuth client_secret downloads |
| 2026-11-13 | — | Docs: design for Google login, guest play, remembered sessions, profile settings and play history (docs/design/login-and-profiles.md); reviewed twice, no code yet |
| 2026-11-13 | — | Feat: end-of-game redesign: win splash with confetti (off when reduced motion is on), hero banner, stat tiles, "most backward 10s" callout, per-player bars with colour dots, "so close" wording only for near misses; works in dark theme |
| 2026-11-13 | — | Fix: Total Movement counts a backward 10 as -10 (it added +10), so it equals how far the piles ended from their starts |
| 2026-11-13 | — | Fix: Railway accepts sockets from the server's own .up.railway.app address (was rejected by CORS); removed the dead client domain from ALLOWED_ORIGINS |
| 2026-11-13 | — | Feat: a refused CORS origin is now logged by name (cors.origin_rejected), so a wrong domain can be told from a bot |
| 2026-11-13 | — | Feat: on desktop the foundation pile cards are the same size as the cards in your hand (one shared size variable); phones unchanged |
| 2026-11-13 | — | Feat: play sounds for everyone: golf clap for a move of 1, groan for a jump over 20, cheer for a backward 10 (replaces the old blip); other players' plays now tick too |
| 2026-11-13 | — | Feat: turn progress ("1 of 2 played") beside Your Hand for the active player, so a disabled End Turn explains itself |
| 2026-11-13 | — | Feat: a pile gets a gold ring and a "−10" or "+10" badge when the selected card would be a backward 10 there |
| 2026-11-13 | — | Feat: foundation pill shows cards left to play and fills as the deck is played down |
| 2026-11-13 | — | Feat: reaction circles carry a ring in the reacting player's colour (hover for the name) |
| 2026-11-13 | — | Feat: tab title shows "(Your turn)" when it is your turn; your turn also vibrates on phones when sound effects are on |
| 2026-11-13 | — | Feat: Settings dialog redesigned (grouped, presets with Custom state, segmented hand size and turn minimum, highest-card slider, visible help text, sticky Save/Discard, read-only summary for non-hosts); minimum players is fixed at 2 |
| 2026-11-13 | — | Fix: Settings number fields could not be cleared or retyped (every keystroke was clamped); lowest card is now a typeable Advanced field with an inline error |
| 2026-11-13 | — | Fix: pile reaction numbers, your own slot, turn dots and the "You're next" label meet 4.5:1 contrast (your own slot measured 1.5 to 2.3:1) |
| 2026-11-13 | — | Feat: dark theme follows the system setting; all overlays use native dialogs (focus containment, Esc, focus return); visible focus ring, press feedback, reduced-motion safe animations, dvh modal heights |
| 2026-11-13 | — | Fix: Pile arrows can now be changed in Solitaire (the old Settings disabled it, although the board honours it) |
| 2026-11-12 | — | Chore: removed the two-service Railway leftovers (start:client script, Vite preview allowedHosts, VITE_SOCKET_URL runbook steps) |
| 2026-11-12 | — | Feat: DEPLOY_TARGET=skiff\|railway sets the default TRUSTED_PROXY_HOPS (2 or 1); the Dockerfile no longer bakes it in, and Railway now runs the same single-container image |
| 2026-11-09 | — | Feat: single-container Skiff deploy (server serves built client, Dockerfile, Skiff skills) |
| 2026-11-10 | — | Fix: a non-function ack argument no longer crashes the server and wipes all games |
| 2026-11-10 | — | Fix: seat takeover via game:rejoin now requires a per-seat rejoin token (rotated on use) |
| 2026-11-10 | — | Fix: undo snapshots are recorded only for accepted plays and capped at 100 |
| 2026-11-10 | — | Fix: players receive only their own hand; other hands and the draw pile are hidden server-side, secret card lookup answered by the server |
| 2026-11-10 | — | Fix: CI pinned to ubuntu-24.04 (ubuntu-latest became 26.04, which Playwright 1.58.2 cannot install on) |
| 2026-11-10 | — | Feat: CI moved to ubuntu-26.04; Playwright upgraded 1.58.2 to 1.65.0, which supports it |
| 2026-11-10 | — | Fix: game:join and game:lookup return one generic "not available" message for missing, started and full games, so ids cannot be probed |
| 2026-11-10 | — | Feat: connection log now records the resolved client IP (to verify TRUSTED_PROXY_HOPS behind ALB and APISIX on Skiff) |
| 2026-11-10 | — | Test: e2e tests for hidden hands over the socket and reconnect with the rejoin token (run in CI as @smoke); undo cap unit test |
| 2026-11-10 | — | Fix: game ids use crypto.randomInt; game:lookup and game:join are also rate limited per client IP (TRUSTED_PROXY_HOPS=2 on Skiff) |
| 2026-11-10 | — | Fix: pile labels, reaction slots and settings version text meet WCAG AA contrast; pile labels 10-11px on phones (were 7-9px) |
| 2026-11-10 | — | Fix: connection indicator is announced to screen readers; in-game players list is keyboard reachable |
| 2026-11-10 | — | Feat: reaction slots sit in a row above (players 1-3) and below (players 4-6) each pile card on all widths; pile tags and rule hints removed |
| 2026-11-10 | — | Feat: one arrow on each side of each pile card (up for ascending, down for descending); Show pile arrows setting per game, default on |
