import type { Pool } from 'pg';
import { GUIDED_RUN_PREFIX } from '@upndown/profile';
import { levelOf, type CountedEvent, type CountedKind, type CountedLevel } from '@upndown/shared-types';

// What the owner's statistics page is made from: anonymous totals of every game (play_counts), and the games signed-in players have saved.
export interface CountRow { day: string; kind: CountedKind; event: CountedEvent; level: CountedLevel; players: number; robots: number; signedIn: boolean; n: number }
export type Counted = Omit<CountRow, 'day' | 'n'>;

/** One saved game. A table's game is one however many of its players are signed in. */
export interface SavedGame {
  kind: CountedKind; outcome: 'won' | 'lost' | 'abandoned'; players: number; robots: number | null; durationMs: number; cardsLeft: number;
  handSize: number; minCards: number; maxCard: number; minCard: number | null; refill: boolean | null; wild: number | null;
  hints: boolean; lookups: boolean; skips: boolean; trades: boolean; undos: boolean;
}
export interface PlayerRow { name: string | null; joined: Date; solitaire: number; daily: number; tables: number; won: number; ended: number; durationMs: number; days: number; last: Date }
export interface AccountTotals { all: number; joined: number; played: number; back: number }
export interface DealRow { day: string; players: number; score: number }

export const MOST_GAMES = 50_000;
export const MOST_PLAYERS = 100;
const ZONE = 'America/Chicago';
const KIND = `case when mode = 'multiplayer' then 'table' when game_id like 'daily-%' then 'daily' when game_id like '${GUIDED_RUN_PREFIX}%' then 'guided' else 'solitaire' end`;

export async function addCount(pool: Pool, day: string, c: Counted): Promise<void> {
  await pool.query(
    `insert into play_counts (day, kind, event, level, players, robots, signed_in, n) values ($1, $2, $3, $4, $5, $6, $7, 1)
     on conflict (day, kind, event, level, players, robots, signed_in) do update set n = play_counts.n + 1`,
    [day, c.kind, c.event, c.level, c.players, c.robots, c.signedIn]
  );
}

export async function readCounts(pool: Pool, fromDay: string): Promise<CountRow[]> {
  return (await pool.query<CountRow>(
    `select to_char(day, 'YYYY-MM-DD') as day, kind, event, level, players, robots, signed_in as "signedIn", n::float8 as n from play_counts where day >= $1 order by day`, [fromDay]
  )).rows;
}

export async function countingSince(pool: Pool): Promise<string | null> {
  return (await pool.query<{ day: string | null }>(`select to_char(min(day), 'YYYY-MM-DD') as day from play_counts`)).rows[0]?.day ?? null;
}

// Everyone's Daily Deal of a day has the same game id, so only a table's rows are put together. Somebody removed from a table has it as
// left early while the others finish it: the game counts as finished.
export async function savedGames(pool: Pool, since: Date): Promise<SavedGame[]> {
  return (await pool.query<SavedGame>(
    `select ${KIND} as kind, case when bool_or(outcome = 'won') then 'won' when bool_or(outcome = 'lost') then 'lost' else 'abandoned' end as outcome,
       max(player_count) as players, max(robot_count) as robots, max(duration_ms) as "durationMs", min(cards_left) as "cardsLeft",
       max(hand_size) as "handSize", max(min_cards_per_turn) as "minCards", max(max_card) as "maxCard",
       (array_agg(settings->'minCardValue'))[1] as "minCard", (array_agg(settings->'autoRefillHand'))[1] as refill, (array_agg(settings->'wildCards'))[1] as wild,
       bool_or(my_hints > 0) as hints, bool_or(my_lookups > 0) as lookups, bool_or(my_skips > 0) as skips, bool_or(my_trades + my_nas_cheats > 0) as trades,
       coalesce(bool_or(my_undos > 0), false) as undos
     from game_results where ended_at >= $1 group by game_id, mode, case when mode = 'solitaire' then user_id end
     order by max(ended_at) desc limit $2`, [since, MOST_GAMES]
  )).rows;
}

/** By name, where the player has chosen one. Most games first. */
export async function savedPlayers(pool: Pool, since: Date): Promise<PlayerRow[]> {
  return (await pool.query<PlayerRow>(
    `select case when u.name_confirmed then u.settings->>'playerName' end as name, u.created_at as joined, t.solitaire, t.daily, t.tables, t.won, t.ended, t."durationMs", t.days, t.last
     from (
       select user_id, (count(*) filter (where kind in ('solitaire', 'guided')))::int as solitaire, (count(*) filter (where kind = 'daily'))::int as daily,
         (count(*) filter (where kind = 'table'))::int as tables, (count(*) filter (where outcome = 'won'))::int as won,
         (count(*) filter (where outcome <> 'abandoned'))::int as ended, sum(duration_ms)::float8 as "durationMs",
         count(distinct (ended_at at time zone '${ZONE}')::date)::int as days, max(ended_at) as last
       from (select user_id, outcome, duration_ms, ended_at, ${KIND} as kind from game_results where ended_at >= $1) r group by user_id
     ) t join users u on u.id = t.user_id order by t.solitaire + t.daily + t.tables desc, t.last desc limit $2`, [since, MOST_PLAYERS]
  )).rows;
}

export async function accountTotals(pool: Pool, since: Date): Promise<AccountTotals> {
  return (await pool.query<AccountTotals>(
    `select (select count(*)::int from users) as all, (select count(*)::int from users where created_at >= $1) as joined, count(*)::int as played, (count(*) filter (where days > 1))::int as back
     from (select count(distinct (ended_at at time zone '${ZONE}')::date) as days from game_results where ended_at >= $1 group by user_id) t`, [since]
  )).rows[0]!;
}

export async function deals(pool: Pool, fromDay: string): Promise<DealRow[]> {
  return (await pool.query<DealRow>(
    `select to_char(day, 'YYYY-MM-DD') as day, count(*)::int as players, avg(score)::float8 as score from daily_results where day >= $1 group by day order by day desc`, [fromDay]
  )).rows;
}

// ---- What they say ----
const rate = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);
const middle = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = sorted.length >> 1;
  return sorted.length % 2 ? sorted[at]! : (sorted[at - 1]! + sorted[at]!) / 2;
};
function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row); else groups.set(key(row), [row]);
  }
  return groups;
}

export interface Tally { started: number; won: number; lost: number; winRate: number | null }
export const tally = (rows: readonly CountRow[]): Tally => {
  const sum = (event: CountedEvent): number => rows.reduce((n, r) => (r.event === event ? n + r.n : n), 0);
  const [won, lost] = [sum('won'), sum('lost')];
  return { started: sum('start'), won, lost, winRate: rate(won, won + lost) };
};

const LEVEL_ORDER: readonly string[] = ['trivial', 'easy', 'normal', 'hard', 'custom'];
const KIND_ORDER: readonly string[] = ['solitaire', 'table', 'daily', 'guided'];
const inOrder = (a: string, b: string): number => {
  const [ka, la] = a.split('|'); const [kb, lb] = b.split('|');
  return KIND_ORDER.indexOf(ka!) - KIND_ORDER.indexOf(kb!) || LEVEL_ORDER.indexOf(la!) - LEVEL_ORDER.indexOf(lb!);
};

export function summariseCounts(rows: readonly CountRow[]) {
  const started = (kept: (r: CountRow) => boolean): number => tally(rows.filter(kept)).started;
  const levels = groupBy(rows, (r) => `${r.kind}|${r.level}`);
  const tables = groupBy(rows.filter((r) => r.kind === 'table'), (r) => `${r.players}|${r.robots}`);
  return {
    total: tally(rows),
    signedInShare: rate(started((r) => r.signedIn), started(() => true)),
    days: [...groupBy(rows, (r) => r.day)].sort(([a], [b]) => (a < b ? 1 : -1)).map(([day, of]) => {
      const by = (kind: CountedKind): number => tally(of.filter((r) => r.kind === kind)).started;
      const t = tally(of);
      return { day, solitaire: by('solitaire') + by('guided'), daily: by('daily'), tables: by('table'), ended: t.won + t.lost, winRate: t.winRate, guests: tally(of.filter((r) => !r.signedIn)).started };
    }),
    levels: [...levels.keys()].sort(inOrder).map((key) => ({ kind: key.split('|')[0] as CountedKind, level: key.split('|')[1] as CountedLevel, ...tally(levels.get(key)!) })),
    tables: [...tables.keys()].sort().map((key) => ({ players: Number(key.split('|')[0]), robots: Number(key.split('|')[1]), ...tally(tables.get(key)!) }))
  };
}

export const levelOfGame = (g: SavedGame): CountedLevel =>
  levelOf({ minCardValue: g.minCard ?? 2, maxCardValue: g.maxCard, handSize: g.handSize, minCardsPerTurn: g.minCards, autoRefillHand: g.refill ?? undefined }, g.kind !== 'table') ?? 'custom';

export interface GamesLine { games: number; left: number; winRate: number | null; minutes: number | null; cardsLeft: number | null }
// Length and cards left are the middle ones: a tab left open overnight must not move them.
const line = (games: readonly SavedGame[]): GamesLine => {
  const ended = games.filter((g) => g.outcome !== 'abandoned');
  const lost = middle(ended.filter((g) => g.outcome === 'lost').map((g) => g.cardsLeft));
  const ms = middle(ended.map((g) => g.durationMs));
  return { games: games.length, left: games.length - ended.length, winRate: rate(ended.filter((g) => g.outcome === 'won').length, ended.length), minutes: ms === null ? null : ms / 60_000, cardsLeft: lost };
};

export function summariseGames(games: readonly SavedGame[]) {
  const levels = groupBy(games, (g) => `${g.kind}|${levelOfGame(g)}`);
  const tables = groupBy(games.filter((g) => g.kind === 'table'), (g) => `${g.players}|${g.robots ?? '?'}`);
  // The guided game and the Daily Deal allow none of these.
  const free = games.filter((g) => g.kind === 'solitaire' || g.kind === 'table');
  const used = (is: (g: SavedGame) => boolean) => {
    const those = free.filter(is);
    const { winRate } = line(those);
    return { games: those.length, share: rate(those.length, free.length), winRate };
  };
  return {
    all: line(games),
    levels: [...levels.keys()].sort(inOrder).map((key) => ({ kind: key.split('|')[0] as CountedKind, level: key.split('|')[1] as CountedLevel, ...line(levels.get(key)!) })),
    tables: [...tables.keys()].sort().map((key) => ({ players: Number(key.split('|')[0]), robots: key.endsWith('?') ? null : Number(key.split('|')[1]), ...line(tables.get(key)!) })),
    features: [
      { name: 'Undo', ...used((g) => g.undos) }, { name: 'Hint', ...used((g) => g.hints) }, { name: 'Card seeker', ...used((g) => g.lookups) },
      { name: 'Trade', ...used((g) => g.trades) }, { name: 'Skip', ...used((g) => g.skips) }, { name: 'Wild cards in the deck', ...used((g) => (g.wild ?? 0) > 0) }
    ]
  };
}
