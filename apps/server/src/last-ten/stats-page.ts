import { lastTenClock, shortPlayerName, type LastTenBoard } from '@upndown/shared-types';
import { count, dayText, esc, page, percent, periods, table, tile } from '../owner-page.js';
import type { summarise } from './counts.js';
import type { PlayerTotals, PuzzleTotals } from './plays.js';

// The owner's statistics as one page of plain HTML, with no script. Only mount.ts sends it, and only to the owner.
const GOALS = { visitsPerShare: 0.5, nextDay: 1 / 3 };
const GRADES = ['', 'Gentle', 'Easy', 'Medium', 'Tricky', 'Hard'];

export interface StatsPage {
  days: number;
  counting: boolean;
  now: number;
  board: LastTenBoard;
  players: readonly PlayerTotals[];
  /** The last day this server has a puzzle for. */
  until: string | null;
  puzzles: ReadonlyArray<PuzzleTotals & { date: string; grade: number }>;
  totals: ReturnType<typeof summarise> | null;
}

const clock = (seconds: number | null): string => (seconds === null ? '–' : lastTenClock(seconds));
const each = (n: number, solved: number): string => (solved === 0 ? '–' : (n / solved).toFixed(1));

function goal(name: string, rate: number | null, target: number, waiting: string): string {
  const met = rate !== null && rate >= target;
  return `<div>${name}<b class="${rate === null ? '' : met ? 'met' : 'short'}">${percent(rate)}</b><span class="quiet">Goal ${percent(target)}. ${rate === null ? waiting : met ? 'Met.' : 'Not yet.'}</span></div>`;
}

export function statsPage({ days, counting, now, board, players, until, puzzles, totals }: StatsPage): string {
  const person = (p: PlayerTotals): string => (p.name ? esc(shortPlayerName(p.name)) : p.member ? 'Signed in, no name yet' : 'Guest');
  const t = totals?.totals;
  return page('UpNDown Daily: statistics', `<header><h1>UpNDown Daily statistics</h1><span><a href="/stats">The full game's statistics</a> &middot; <a href="/daily">Back to the puzzle</a></span></header>
<p class="quiet">Only you can open this page. Days run from midnight to midnight in Chicago; it is now ${new Date(now).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })} there.</p>
<h2>Today's fastest five</h2>
${table('Fastest five today', ['Place', 'Player', 'Time'], board.top.map((r) => [String(r.place), r.name ? esc(r.name) : 'Guest', clock(r.seconds)]), 'Nobody yet.', 2)}
<p class="quiet">Solved by ${count(board.solved)} today.</p>
<h2>Goals and visitors</h2>
${periods(days)}
${counting ? '' : '<p><strong>Counting is off,</strong> so nothing is being added here. Set LAST_TEN_COUNTING to on.</p>'}
${totals && t ? `<div class="goals">${goal('Visits for each result shared', totals.rates.visitsPerShare, GOALS.visitsPerShare, 'Nothing shared yet.')}${goal('Back the next day', totals.rates.nextDay, GOALS.nextDay, 'Known two days after the first solve.')}</div>
<div class="tiles">${tile('Started', count(t.start))}${tile('Solved', count(t.finish))}${tile('Shared', count(t.share))}${tile('Visits from links', count(t.visit))}${tile('Back in a week', percent(totals.rates.nextWeek))}</div>
<h2>Day by day</h2>${table('Day by day', ['Day', 'Started', 'Solved', 'Shared', 'Visits', 'Back next day'], [...totals.days].reverse().map((d) => [dayText(d.day), count(d.start), count(d.finish), count(d.share), count(d.visit), percent(d.nextDayRate)]), 'Nothing counted in this period.')}` : ''}
<h2>Puzzles</h2>
<p class="quiet">${until ? `This server has puzzles until ${until}. ` : ''}All plays the server has seen, late ones too; games guests never finished are dropped after 30 days. Take-backs and checks are for each solve; time is the middle one.</p>
${table('Puzzles', ['No.', 'Day', 'Graded', 'Started', 'Solved', 'Without help', 'Take-backs', 'Checks', 'Time'], puzzles.map((p) => [String(p.no), dayText(p.date), GRADES[p.grade] ?? '', count(p.started), count(p.solved), count(p.clean), each(p.backs, p.solved), each(p.checks, p.solved), clock(p.seconds)]), 'No plays yet.', 3)}
<h2>Players</h2>
<p class="quiet">The ${players.length < 100 ? '' : '100 '}players with most solves. A guest is one browser, so somebody who plays in two is two guests.</p>
${table('Players', ['Player', 'Started', 'Solved', 'Without help', 'Take-backs', 'Checks', 'Time', 'Last played'], players.map((p) => [person(p), count(p.started), count(p.solved), count(p.clean), each(p.backs, p.solved), each(p.checks, p.solved), clock(p.seconds), dayText(p.last)]), 'No plays yet.')}`);
}
