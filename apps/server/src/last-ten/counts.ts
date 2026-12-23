import type { Pool } from 'pg';
import { LAST_TEN_EVENTS, LAST_TEN_PLACES, dailyDateOf, lastTenDayOf, type LastTenCount, type LastTenEvent, type LastTenPlace } from '@upndown/shared-types';
import type { Log } from './log.js';

// Daily totals, never who: a row is a day, a puzzle, what happened and where, and how often. Totals gather in memory and are added
// to Postgres every few seconds; with no database they stay in memory until a restart.
export interface CountRow { day: string; no: number; event: LastTenEvent; place: LastTenPlace; n: number }
/** Finishing times: how many players of a puzzle fell in each band. */
export interface TimeRow { no: number; band: number; n: number }
/** Each band ends below this many seconds; one more, open at the end, follows the last. */
export const TIME_BANDS = [30, 60, 90, 120, 180, 300, 600] as const;
export const bandOf = (seconds: number): number => {
  const at = TIME_BANDS.findIndex((end) => seconds < end);
  return at < 0 ? TIME_BANDS.length : at;
};
const FLUSH_MS = 5_000;
const MAX_KEYS = 50_000;
const DAY_MS = 86_400_000;

type Totals = Map<string, number>;
const add = (totals: Totals, key: string, n: number): void => {
  if (totals.has(key) || totals.size < MAX_KEYS) totals.set(key, (totals.get(key) ?? 0) + n);
};
const countKey = (r: Omit<CountRow, 'n'>): string => [r.day, r.no, r.event, r.place].join('|');
const countRow = ([key, n]: [string, number]): CountRow => {
  const [day, no, event, place] = key.split('|');
  return { day: day!, no: Number(no), event: event as LastTenEvent, place: place as LastTenPlace, n };
};
const timeRow = ([key, n]: [string, number]): TimeRow => {
  const [no, band] = key.split('|').map(Number);
  return { no: no!, band: band!, n };
};
const sorted = (totals: Totals): Array<[string, number]> => [...totals].sort(([a], [b]) => (a < b ? -1 : 1));

export class LastTenCounts {
  private counts: Totals = new Map();
  private times: Totals = new Map();
  /** Counts turned away for coming too fast, since the server started. */
  refused = 0;
  private flushing: Promise<void> | null = null;
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly pool: () => Pool | undefined, private readonly log: Log) {
    this.timer = setInterval(() => { void this.flush(); }, FLUSH_MS);
    this.timer.unref();
  }

  storage(): 'database' | 'memory' { return this.pool() ? 'database' : 'memory'; }

  record({ event, place, no, seconds }: LastTenCount, now: number): void {
    add(this.counts, countKey({ day: lastTenDayOf(now), no, event, place }), 1);
    if (event === 'finish' && seconds !== undefined) add(this.times, `${no}|${bandOf(seconds)}`, 1);
  }

  flush(): Promise<void> {
    this.flushing ??= this.write().finally(() => { this.flushing = null; });
    return this.flushing;
  }

  private async write(): Promise<void> {
    const pool = this.pool();
    if (!pool || (this.counts.size === 0 && this.times.size === 0)) return;
    const { counts, times } = this;
    this.counts = new Map();
    this.times = new Map();
    try {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query('begin');
        // In key order, so two servers adding to the same rows (a redeploy) cannot lock each other out.
        const c = sorted(counts).map(countRow);
        await client.query(
          `insert into last_ten_counts (day, puzzle_no, event, place, n)
           select * from unnest($1::date[], $2::int[], $3::text[], $4::text[], $5::bigint[])
           on conflict (day, puzzle_no, event, place) do update set n = last_ten_counts.n + excluded.n`,
          [c.map((r) => r.day), c.map((r) => r.no), c.map((r) => r.event), c.map((r) => r.place), c.map((r) => r.n)]
        );
        const t = sorted(times).map(timeRow);
        await client.query(
          `insert into last_ten_times (puzzle_no, band, n)
           select * from unnest($1::int[], $2::smallint[], $3::bigint[])
           on conflict (puzzle_no, band) do update set n = last_ten_times.n + excluded.n`,
          [t.map((r) => r.no), t.map((r) => r.band), t.map((r) => r.n)]
        );
        await client.query('commit');
      } catch (err) {
        await client.query('rollback').catch(() => { broken = true; });
        throw err;
      } finally {
        client.release(broken);
      }
    } catch (err) {
      for (const [key, n] of counts) add(this.counts, key, n);
      for (const [key, n] of times) add(this.times, key, n);
      const code = (err as { code?: unknown }).code;
      this.log('warn', 'last_ten.counts_not_saved', { code: typeof code === 'string' ? code : 'unknown' });
    }
  }

  async read(fromDay: string): Promise<{ counts: CountRow[]; times: TimeRow[] }> {
    await this.flush();
    const pool = this.pool();
    const counts: Totals = new Map([...this.counts].filter(([key]) => key.slice(0, 10) >= fromDay));
    const times: Totals = new Map(this.times);
    if (pool) {
      const c = await pool.query<CountRow>(
        `select to_char(day, 'YYYY-MM-DD') as day, puzzle_no as no, event, place, n::float8 as n from last_ten_counts where day >= $1`, [fromDay]
      );
      for (const r of c.rows) counts.set(countKey(r), (counts.get(countKey(r)) ?? 0) + r.n);
      const t = await pool.query<TimeRow>('select puzzle_no as no, band, n::float8 as n from last_ten_times');
      for (const r of t.rows) times.set(`${r.no}|${r.band}`, (times.get(`${r.no}|${r.band}`) ?? 0) + r.n);
    }
    return { counts: sorted(counts).map(countRow), times: sorted(times).map(timeRow) };
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    // A database that hangs must not hold up a redeploy.
    await Promise.race([
      Promise.resolve(this.flushing).then(() => this.flush()),
      new Promise<void>((resolve) => { setTimeout(resolve, 5_000).unref(); })
    ]);
  }
}

// ---- What the totals say ----
const rate = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 1000 : null);
export const shiftDay = (day: string, by: number): string => dailyDateOf(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS);

// The middle time, taking the times of a band as spread evenly over it. At least 600 is all that can be said of the last band.
export function medianSeconds(bands: readonly number[]): number | null {
  const total = bands.reduce((sum, n) => sum + n, 0);
  if (total === 0) return null;
  let before = 0;
  for (const [i, n] of bands.entries()) {
    if (before + n >= total / 2 && n > 0) {
      const from = i === 0 ? 0 : TIME_BANDS[i - 1]!;
      const to = TIME_BANDS[i] ?? from;
      return Math.round(from + ((total / 2 - before) / n) * (to - from));
    }
    before += n;
  }
  return null;
}

// A day's return share is known once the day it looks ahead to is over: people who finished on `day`, against browsers that said on
// day + 1 (or + 7) that they had. Over a period only days whose return is known count, on both sides of the division.
function rates(rows: readonly CountRow[], today: string) {
  const sum = (event: LastTenEvent, day?: string): number => rows.reduce((n, r) => (r.event === event && (!day || r.day === day) ? n + r.n : n), 0);
  const days = [...new Set(rows.filter((r) => r.event === 'finish').map((r) => r.day))];
  const back = (event: LastTenEvent, after: number): number | null => {
    const known = days.filter((day) => shiftDay(day, after) < today);
    return rate(known.reduce((n, day) => n + sum(event, shiftDay(day, after)), 0), known.reduce((n, day) => n + sum('finish', day), 0));
  };
  return { visitsPerShare: rate(sum('visit'), sum('share')), finishRate: rate(sum('finish'), sum('start')), nextDay: back('nextDay', 1), nextWeek: back('nextWeek', 7) };
}
const totals = (rows: readonly CountRow[]): Record<LastTenEvent, number> =>
  Object.fromEntries(LAST_TEN_EVENTS.map((event) => [event, rows.reduce((n, r) => (r.event === event ? n + r.n : n), 0)])) as Record<LastTenEvent, number>;
function groupBy<K>(rows: readonly CountRow[], key: (row: CountRow) => K): Map<K, CountRow[]> {
  const groups = new Map<K, CountRow[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row); else groups.set(key(row), [row]);
  }
  return groups;
}

export function summarise(counts: readonly CountRow[], times: readonly TimeRow[], today: string) {
  const byDay = groupBy(counts, (r) => r.day);
  const byPlace = groupBy(counts, (r) => r.place);
  const byPuzzle = groupBy(counts, (r) => r.no);
  const timesOf = new Map<number, number[]>();
  for (const { no, band, n } of times) {
    const bands = timesOf.get(no) ?? new Array<number>(TIME_BANDS.length + 1).fill(0);
    bands[band] = (bands[band] ?? 0) + n;
    timesOf.set(no, bands);
  }
  const returned = (day: string, event: LastTenEvent, after: number): number | null => {
    const later = shiftDay(day, after);
    return later < today ? rate(totals(byDay.get(later) ?? [])[event], totals(byDay.get(day) ?? []).finish) : null;
  };
  return {
    totals: totals(counts),
    rates: rates(counts, today),
    places: Object.fromEntries(LAST_TEN_PLACES.map((place) => [place, { totals: totals(byPlace.get(place) ?? []), rates: rates(byPlace.get(place) ?? [], today) }])),
    days: [...byDay.keys()].sort().map((day) => {
      const t = totals(byDay.get(day)!);
      return { day, ...t, visitsPerShare: rate(t.visit, t.share), finishRate: rate(t.finish, t.start), nextDayRate: returned(day, 'nextDay', 1), nextWeekRate: returned(day, 'nextWeek', 7) };
    }),
    puzzles: [...byPuzzle.keys()].sort((a, b) => a - b).map((no) => {
      const t = totals(byPuzzle.get(no)!);
      const bands = timesOf.get(no) ?? new Array<number>(TIME_BANDS.length + 1).fill(0);
      return { no, start: t.start, finish: t.finish, finishRate: rate(t.finish, t.start), medianSeconds: medianSeconds(bands), times: bands };
    }),
    timeBands: [...TIME_BANDS.map((end) => `under ${end} s`), `${TIME_BANDS.at(-1)} s or more`]
  };
}
