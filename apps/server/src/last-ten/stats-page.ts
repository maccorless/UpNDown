import { lastTenClock, shortPlayerName, type LastTenBoard } from '@upndown/shared-types';
import type { summarise } from './counts.js';
import type { PlayerTotals, PuzzleTotals } from './plays.js';

// The owner's statistics as one page of plain HTML, with no script. Only mount.ts sends it, and only to the owner.
export const STATS_PERIODS = [7, 30, 90, 365] as const;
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

// Player names are whatever people typed.
const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const count = (n: number): string => n.toLocaleString('en-US');
const percent = (rate: number | null): string => (rate === null ? '–' : `${Math.round(rate * 100)}%`);
const clock = (seconds: number | null): string => (seconds === null ? '–' : lastTenClock(seconds));
const dayText = (date: string | Date): string => new Date(date).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).replace(' ', '\u00a0');
const each = (n: number, solved: number): string => (solved === 0 ? '–' : (n / solved).toFixed(1));

const CSS = `*{box-sizing:border-box}body{margin:0;background:#f4f6fa;color:#0c1f3f;font:16px/1.45 system-ui,sans-serif}
main{max-width:1000px;margin:0 auto;padding:20px 16px 48px}header{display:flex;flex-wrap:wrap;gap:8px 20px;align-items:baseline;justify-content:space-between}
h1{margin:0;font-size:26px}h2{margin:36px 0 4px;font-size:19px}p{margin:4px 0 10px;max-width:68ch}.quiet{color:#47587a}a{color:#0b5c9c}
nav{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0}nav a{padding:9px 14px;border:1px solid #b9c5da;border-radius:20px;background:#fff;text-decoration:none}nav a[aria-current]{background:#0c1f3f;border-color:#0c1f3f;color:#fff}
.goals,.tiles{display:grid;gap:12px}.goals{grid-template-columns:repeat(auto-fit,minmax(260px,1fr))}.tiles{grid-template-columns:repeat(auto-fit,minmax(130px,1fr));margin-top:12px}
.goals div,.tiles div{padding:14px 16px;border-radius:12px;background:#fff}.goals b,.tiles b{display:block;font-size:28px;line-height:1.2;font-variant-numeric:tabular-nums}.goals b{font-size:36px}
.met{color:#066357}.short{color:#a82a21}.table{overflow-x:auto;border-radius:12px;background:#fff}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{padding:9px 12px;text-align:right;white-space:nowrap;border-top:1px solid #e3e8f1}thead th{border-top:0;font-size:14px;color:#47587a}th:first-child,td:first-child,.l{text-align:left}tbody th{font-weight:600}.l,tbody th{white-space:normal}@media(max-width:480px){th,td{padding:9px 8px}}
.go{display:inline-block;margin:12px 0;padding:13px 22px;border-radius:26px;background:#0c1f3f;color:#fff;text-decoration:none;font-weight:600}a:focus-visible,.table:focus-visible{outline:3px solid #d98e00;outline-offset:2px}`;

const page = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;

/** What everybody else gets. */
export const privatePage = (owned: boolean, refused: boolean): string => page('Private page', `<h1>This page is private</h1>
<p>${refused ? 'That Google account cannot open it.' : 'Only the owner of UpNDown can open it.'}</p>
${owned ? `<a class="go" href="/auth/google/start?owner=1">${refused ? 'Try another Google account' : 'I am the owner: check with Google'}</a>
<p class="quiet">Google is asked for your email address, only to check it. It is not kept.</p>` : ''}<p><a href="/daily">UpNDown Daily</a></p>`);

function table(label: string, heads: readonly string[], rows: ReadonlyArray<readonly string[]>, empty: string, words = 1): string {
  if (rows.length === 0) return `<p class="quiet">${empty}</p>`;
  const left = (i: number): string => (i > 0 && i < words ? ' class="l"' : '');
  return `<div class="table" tabindex="0" role="region" aria-label="${label}"><table><thead><tr>${heads.map((h, i) => `<th scope="col"${left(i)}>${h}</th>`).join('')}</tr></thead><tbody>${
    rows.map((row) => `<tr>${row.map((cell, i) => (i === 0 ? `<th scope="row">${cell}</th>` : `<td${left(i)}>${cell}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function goal(name: string, rate: number | null, target: number, waiting: string): string {
  const met = rate !== null && rate >= target;
  return `<div>${name}<b class="${rate === null ? '' : met ? 'met' : 'short'}">${percent(rate)}</b><span class="quiet">Goal ${percent(target)}. ${rate === null ? waiting : met ? 'Met.' : 'Not yet.'}</span></div>`;
}

export function statsPage({ days, counting, now, board, players, until, puzzles, totals }: StatsPage): string {
  const tile = (name: string, n: string): string => `<div>${name}<b>${n}</b></div>`;
  const person = (p: PlayerTotals): string => (p.name ? esc(shortPlayerName(p.name)) : p.member ? 'Signed in, no name yet' : 'Guest');
  const t = totals?.totals;
  return page('UpNDown Daily: statistics', `<header><h1>UpNDown Daily statistics</h1><a href="/daily">Back to the puzzle</a></header>
<p class="quiet">Only you can open this page. Days run from midnight to midnight in Chicago; it is now ${new Date(now).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })} there.</p>
<h2>Today's fastest five</h2>
${table('Fastest five today', ['Place', 'Player', 'Time'], board.top.map((r) => [String(r.place), r.name ? esc(r.name) : 'Guest', clock(r.seconds)]), 'Nobody yet.', 2)}
<p class="quiet">Solved by ${count(board.solved)} today.</p>
<h2>Goals and visitors</h2>
<nav aria-label="Period">${STATS_PERIODS.map((n) => `<a href="?days=${n}"${n === days ? ' aria-current="page"' : ''}>${n === 365 ? 'A year' : `${n} days`}</a>`).join('')}</nav>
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
