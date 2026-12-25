import { lastTenDayOf, shortPlayerName, type CountedKind, type CountedLevel } from '@upndown/shared-types';
import { count, dayText, esc, page, percent, periods, table, tile } from '../owner-page.js';
import { MOST_GAMES, MOST_PLAYERS, type AccountTotals, type DealRow, type PlayerRow, type summariseCounts, type summariseGames } from './data.js';

// The owner's statistics of the full game, as one page of plain HTML. Only mount.ts sends it, and only to the owner.
const KINDS: Record<CountedKind, string> = { solitaire: 'Solitaire', table: 'Multiplayer', daily: 'Daily Deal', guided: 'Guided first game' };
const LEVELS: Record<CountedLevel, string> = { trivial: 'Trivial', easy: 'Easy', normal: 'Normal', hard: 'Hard', custom: 'Own settings' };
const levelText = (kind: CountedKind, level: CountedLevel): string => (kind === 'guided' ? '–' : LEVELS[level]);
const people = (n: number): string => `${n} ${n === 1 ? 'person' : 'people'}`;
const seats = (players: number, robots: number | null): string =>
  robots === null ? `${players} players` : robots === 0 ? people(players) : `${people(players - robots)}, ${robots} ${robots === 1 ? 'robot' : 'robots'}`;
const minutes = (n: number | null): string => (n === null ? '–' : `${n < 10 ? n.toFixed(1) : Math.round(n)} min`);
const hours = (ms: number): string => (ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);
const dayOf = (at: Date): string => dayText(lastTenDayOf(at.getTime()));
const middle = (n: number | null): string => (n === null ? '–' : String(Math.round(n)));

export interface PlayStatsPage {
  days: number;
  since: string | null;
  counts: ReturnType<typeof summariseCounts>;
  games: ReturnType<typeof summariseGames>;
  players: readonly PlayerRow[];
  accounts: AccountTotals;
  deals: readonly DealRow[];
}

export function playStatsPage({ days, since, counts, games, players, accounts, deals }: PlayStatsPage): string {
  const t = counts.total;
  return page('UpNDown: statistics', `<header><h1>UpNDown statistics</h1><span><a href="/daily/stats">UpNDown Daily's statistics</a> &middot; <a href="/">Back to the game</a></span></header>
<p class="quiet">Only you can open this page. Days run from midnight to midnight in Chicago.</p>
${periods(days)}
<h2>Everyone's games</h2>
<p class="quiet">Guests and signed-in players, as totals only. ${since ? `Counted since ${dayText(since)}.` : 'Nothing counted yet.'} A solitaire game counts as started when its first card is played; one played with no connection is not counted.</p>
<div class="tiles">${tile('Started', count(t.started))}${tile('Finished', count(t.won + t.lost))}${tile('Won', percent(t.winRate))}${tile('Started signed in', percent(counts.signedInShare))}</div>
<h2>Day by day</h2>
${table('Day by day', ['Day', 'Solitaire', 'Daily Deal', 'Multiplayer', 'By guests', 'Finished', 'Won'], counts.days.map((d) => [dayText(d.day), count(d.solitaire), count(d.daily), count(d.tables), count(d.guests), count(d.ended), percent(d.winRate)]), 'Nothing counted in this period.')}
<h2>By difficulty</h2>
${table('By difficulty', ['Game', 'Level', 'Started', 'Finished', 'Won'], counts.levels.map((l) => [KINDS[l.kind], levelText(l.kind, l.level), count(l.started), count(l.won + l.lost), percent(l.winRate)]), 'Nothing counted in this period.', 2)}
<h2>By table</h2>
${table('By table', ['At the table', 'Started', 'Finished', 'Won'], counts.tables.map((l) => [seats(l.players, l.robots), count(l.started), count(l.won + l.lost), percent(l.winRate)]), 'No multiplayer games counted in this period.')}
<h2>Signed-in players</h2>
<p class="quiet">From here on: the games signed-in players have saved, from before counting began too. ${players.length < MOST_PLAYERS ? '' : `The ${MOST_PLAYERS} with most games. `}Won is out of the games they finished.</p>
<div class="tiles" style="margin-bottom:12px">${tile('Accounts', count(accounts.all))}${tile('New', count(accounts.joined))}${tile('Played', count(accounts.played))}${tile('On two days or more', count(accounts.back))}</div>
${table('Players', ['Player', 'Solitaire', 'Daily Deal', 'Multiplayer', 'Won', 'Time', 'Days', 'Joined', 'Last played'], players.map((p) => [p.name ? esc(shortPlayerName(p.name)) : 'No name yet', count(p.solitaire), count(p.daily), count(p.tables), percent(p.ended ? p.won / p.ended : null), hours(p.durationMs), count(p.days), dayOf(p.joined), dayOf(p.last)]), 'No saved games in this period.')}
<h2>Their games</h2>
<p class="quiet">Length and cards left are medians; cards left is for lost games. Levels go by today's settings, so older solitaire games with a hand of 7 show as Hard.${games.all.games < MOST_GAMES ? '' : ` The latest ${count(MOST_GAMES)} games.`}</p>
${table('Their games by difficulty', ['Game', 'Level', 'Games', 'Left early', 'Won', 'Length', 'Cards left'], games.levels.map((l) => [KINDS[l.kind], levelText(l.kind, l.level), count(l.games), count(l.left), percent(l.winRate), minutes(l.minutes), middle(l.cardsLeft)]), 'No saved games in this period.', 2)}
<h2>Their tables</h2>
${table('Their tables', ['At the table', 'Games', 'Left early', 'Won', 'Length', 'Cards left'], games.tables.map((l) => [seats(l.players, l.robots), count(l.games), count(l.left), percent(l.winRate), minutes(l.minutes), middle(l.cardsLeft)]), 'No saved multiplayer games in this period.')}
<h2>What they use</h2>
<p class="quiet">Out of their solitaire and multiplayer games: how many used it, and how many of those were won.</p>
${table('What they use', ['Feature', 'Games', 'Of all', 'Won'], games.all.games === 0 ? [] : games.features.map((f) => [f.name, count(f.games), percent(f.share), percent(f.winRate)]), 'No saved games in this period.')}
<h2>Daily Deal scores</h2>
${table('Daily Deal scores', ['Day', 'Players', 'Average score'], deals.map((d) => [dayText(d.day), count(d.players), String(Math.round(d.score))]), 'No scores in this period.')}`);
}
