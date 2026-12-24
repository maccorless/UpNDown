import { createHmac, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { lastTenOpens, lastTenToday, packLastTenResult, shortPlayerName, unpackLastTenResult, type LastTenBar, type LastTenBoard, type LastTenFinish, type LastTenPast, type LastTenStart } from '@upndown/shared-types';
import type { Log } from './log.js';

// Every play of UpNDown Daily, by player: for the board, a signed-in player's calendar, and grading the puzzles by how people really do.
const SWEEP_MS = 60 * 60_000;
/** A game still going at midnight may finish this much later and count for its day, as in the browser. */
const GRACE_MS = 60 * 60_000;
/** Nobody reads the cards, thinks and makes ten plays faster than this. */
export const LAST_TEN_LEAST_MS = 10_000;
/** New games kept in a day from one connection, enough for a school, and from guests altogether. Past it a game is still played, but not
 *  kept. Without a limit anybody could fill the database, which holds the accounts too, by starting games under made-up players. */
export const MOST_FROM_NETWORK = 500;
export const MOST_FROM_GUESTS = 50_000;
const GUEST_DAYS = 400;
const UNFINISHED_DAYS = 30;
const TOP = 5;
const SHARED_MS = 5000;
const MOST_SECONDS = 1_000_000;

export interface GradingRow { no: number; player: string; seconds: number; backs: number; checks: number }
export interface PuzzleRow { no: number; started: number; solved: number; clean: number }

/** For the owner's page: every play the server saw, not only first ones. */
export interface PuzzleTotals { no: number; started: number; solved: number; clean: number; backs: number; checks: number; seconds: number | null }
export interface PlayerTotals { name: string | null; member: boolean; started: number; solved: number; clean: number; backs: number; checks: number; seconds: number | null; last: Date }
const TOTALS = `count(*)::int as started, count(finished_at)::int as solved, (count(*) filter (where finished_at is not null and backs + checks = 0))::int as clean,
  coalesce(sum(backs), 0)::int as backs, coalesce(sum(checks), 0)::int as checks, round(percentile_cont(0.5) within group (order by seconds))::int as seconds`;
const MOST_PLAYERS = 100;

export class LastTenPlays {
  private readonly timer: NodeJS.Timeout;
  private readonly shared = new Map<number, { at: number; board: Promise<LastTenBoard> }>();

  constructor(private readonly db: () => Pool | undefined, private readonly secret: string, private readonly log: Log) {
    this.timer = setInterval(() => { void this.sweep(); }, SWEEP_MS);
    this.timer.unref();
  }

  private begun = { day: 0, guests: 0, networks: new Map<string, number>() };
  // Only counted in memory: a restart gives everybody their day's games again, which does no harm.
  private room(network: string | null, userId: string | null, now: number): boolean {
    const day = lastTenToday(now);
    if (this.begun.day !== day) this.begun = { day, guests: 0, networks: new Map() };
    return (userId !== null || this.begun.guests < MOST_FROM_GUESTS) && (network === null || (this.begun.networks.get(network) ?? 0) < MOST_FROM_NETWORK);
  }
  private count(network: string | null, userId: string | null): void {
    if (userId === null) this.begun.guests += 1;
    if (network !== null) this.begun.networks.set(network, (this.begun.networks.get(network) ?? 0) + 1);
  }

  stop(): void { clearInterval(this.timer); }
  ready(): boolean { return this.db() !== undefined; }

  // Keyed, and with the puzzle in it: the same address on two days gives two unrelated values.
  private addressHash(no: number, network: string): Buffer {
    return createHmac('sha256', this.secret).update(`last-ten|${no}|${network}`).digest();
  }

  private async within<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.db()!.connect();
    let broken = false;
    try {
      await client.query('begin');
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (err) {
      await client.query('rollback').catch(() => { broken = true; });
      throw err;
    } finally {
      client.release(broken);
    }
  }

  /** The first start of a browser at a puzzle is kept. On its day, the first start from an address is the one that may reach the board.
   *  `network` is null where the address is not known; then nobody is held to it. */
  async start({ player, no, place, begun }: LastTenStart, network: string | null, userId: string | null, now: number): Promise<void> {
    if (!this.room(network, userId, now)) return;
    await this.within(async (client) => {
      const added = await client.query(
        `insert into last_ten_plays (puzzle_no, player, user_id, place, started_at) values ($1, $2, (select id from users where id = $3), $4, $5)
         on conflict do nothing`, [no, player, userId, place, new Date(now)]
      );
      if (added.rowCount === 0) return;
      this.count(network, userId);
      let bar: LastTenBar | null = null;
      if (no !== lastTenToday(now)) bar = 'late';
      else {
        const first = network === null ? null : await client.query('insert into last_ten_addresses (puzzle_no, address_hash) values ($1, $2) on conflict do nothing', [no, this.addressHash(no, network)]);
        const before = userId ? await client.query('select 1 from last_ten_plays where user_id = $1 and puzzle_no = $2 and player <> $3 limit 1', [userId, no, player]) : null;
        if (begun) bar = 'begun';
        else if (before?.rowCount) bar = 'again';
        else if (first?.rowCount === 0) bar = 'address';
      }
      if (bar) await client.query('update last_ten_plays set bar = $3 where puzzle_no = $1 and player = $2', [no, player, bar]);
    });
  }

  /** Timed from when the start arrived, or by the player's own clock if that says longer: a start can be slow to arrive.
   *  Only the first finish counts. False: this browser never started it. */
  async finish(play: LastTenFinish, userId: string | null, now: number): Promise<boolean> {
    const inTime = now < lastTenOpens(play.no + 1) + GRACE_MS;
    const done = await this.db()!.query(
      `update last_ten_plays set finished_at = $3, took_ms = least(2000000000, greatest(extract(epoch from ($3::timestamptz - started_at)), $4::int) * 1000)::int,
         seconds = $4::int, backs = $5, checks = $6, wrong = $7, user_id = coalesce(user_id, (select id from users where id = $8)),
         bar = case when bar is not null then bar when not $9::boolean then 'late'
                    when greatest(extract(epoch from ($3::timestamptz - started_at)), $4::int) * 1000 < $10::int then 'quick' end
       where puzzle_no = $1 and player = $2 and finished_at is null`,
      [play.no, play.player, new Date(now), Math.min(play.seconds, MOST_SECONDS), play.backs, play.checks, play.wrong.map((n) => Math.min(9, n)).join(''), userId, inTime, LAST_TEN_LEAST_MS]
    );
    if (done.rowCount) {
      this.shared.delete(play.no);
      return true;
    }
    return Boolean((await this.db()!.query('select 1 from last_ten_plays where puzzle_no = $1 and player = $2', [play.no, play.player])).rowCount);
  }

  /** Everyone who has not solved it gets the same answer, worked out at most every few seconds however many ask. */
  async board(no: number, player: string | null, userId: string | null): Promise<LastTenBoard> {
    const played = (player ?? userId) !== null && (await this.db()!.query(
      'select 1 from last_ten_plays where puzzle_no = $1 and (player = $2 or user_id = $3) and finished_at is not null and not imported limit 1', [no, player, userId]
    )).rowCount;
    if (played) return this.rank(no, player, userId);
    const known = this.shared.get(no);
    if (known && Math.abs(Date.now() - known.at) < SHARED_MS) return known.board;
    const board = this.rank(no, null, null);
    if (this.shared.size >= 100) this.shared.clear();
    this.shared.set(no, { at: Date.now(), board });
    board.catch(() => { this.shared.delete(no); });
    return board;
  }

  // An account has one play at a puzzle, its first, whichever of its browsers made it.
  private async rank(no: number, player: string | null, userId: string | null): Promise<LastTenBoard> {
    const { rows } = await this.db()!.query<{ solved: number; place: number | null; took_ms: number | null; name: string | null; me: boolean; help: boolean; bar: LastTenBar | null; would: number | null }>(
      `with plays as (
         select player, user_id, took_ms, finished_at, bar, backs + checks > 0 as help, coalesce(user_id, player) as who,
           row_number() over (partition by coalesce(user_id, player) order by started_at, player) as nth,
           coalesce(bool_or(user_id = $3 or player = $2) over (partition by coalesce(user_id, player)), false) as me
         from last_ten_plays where puzzle_no = $1 and not imported
       ), solved as (
         select distinct on (who) *, nth = 1 and bar is null and not help as counts from plays where finished_at is not null order by who, nth
       ), placed as (
         select *, case when counts then (row_number() over (partition by counts order by took_ms, finished_at, player))::int end as place from solved
       )
       select n.solved, place, took_ms, coalesce(me, false) as me, help, bar, case when u.name_confirmed then u.settings->>'playerName' end as name,
         case when p.me and p.nth = 1 and p.bar = 'late' and not p.help and p.took_ms >= $5
           then (select count(*)::int + 1 from placed o where o.counts and o.took_ms <= p.took_ms) end as would
       from (select count(*)::int as solved from solved) n left join placed p on p.place <= $4 or p.me left join users u on u.id = p.user_id
       order by place nulls last`, [no, player, userId, TOP, LAST_TEN_LEAST_MS]
    );
    const me = rows.find((r) => r.me);
    const seconds = (r: { took_ms: number | null }): number => Math.floor((r.took_ms ?? 0) / 1000);
    return {
      no, solved: rows[0]?.solved ?? 0,
      top: rows.filter((r) => r.place !== null && r.place <= TOP).map((r) => ({ place: r.place!, name: r.name ? shortPlayerName(r.name) : null, seconds: seconds(r), me: r.me })),
      mine: !me ? null : me.place !== null ? { place: me.place, seconds: seconds(me) } : { bar: me.help ? 'help' : me.bar ?? 'again', ...(me.would === null ? {} : { would: me.would }) }
    };
  }

  /** A browser's plays join the account signed in there, with results from before plays were kept. Answers with all the account's. */
  async join(userId: string, player: string, results: readonly LastTenPast[], network: string | null, now: number): Promise<Array<LastTenPast>> {
    const today = lastTenToday(now);
    const known = results.flatMap(({ code, backs, late }) => {
      const r = unpackLastTenResult(code);
      return r && r.no <= today ? [{ ...r, backs, late }] : [];
    });
    await this.within(async (client) => {
      await client.query('update last_ten_plays set user_id = (select id from users where id = $1) where player = $2 and user_id is null', [userId, player]);
      // Never over a play the server saw, from this browser or another.
      const added = await client.query<{ no: number }>(
        `insert into last_ten_plays (puzzle_no, player, user_id, place, started_at, finished_at, seconds, backs, checks, wrong, bar, imported)
         select distinct on (r.no) r.no, $2, u.id, 'site', $3::timestamptz, $3::timestamptz, r.seconds, r.backs, r.checks, r.wrong, case when r.late then 'late' else 'begun' end, true
         from unnest($4::int[], $5::int[], $6::int[], $7::int[], $8::text[], $9::boolean[]) as r(no, seconds, backs, checks, wrong, late) join users u on u.id = $1
         where not exists (select 1 from last_ten_plays p where p.user_id = $1 and p.puzzle_no = r.no and p.finished_at is not null)
         on conflict (puzzle_no, player) do nothing returning puzzle_no as no`,
        [userId, player, new Date(now), known.map((r) => r.no), known.map((r) => r.seconds), known.map((r) => r.backs), known.map((r) => r.nudges), known.map((r) => r.wrong.join('')), known.map((r) => r.late)]
      );
      // Today's, solved without the server seeing it start: its connection has had its play all the same.
      if (network !== null && added.rows.some((r) => r.no === today)) {
        await client.query('insert into last_ten_addresses (puzzle_no, address_hash) values ($1, $2) on conflict do nothing', [today, this.addressHash(today, network)]);
      }
    });
    const all = await this.db()!.query<{ no: number; seconds: number; backs: number; checks: number; wrong: string; late: boolean }>(
      `select distinct on (puzzle_no) puzzle_no as no, seconds, backs, checks, wrong,
         case when imported then bar = 'late'
              else finished_at >= timestamptz '2026-12-21 00:00:00+00' + make_interval(days => puzzle_no, hours => 1) end as late
       from last_ten_plays where user_id = $1 and finished_at is not null order by puzzle_no, finished_at`, [userId]
    );
    return all.rows.map((r) => ({ code: packLastTenResult({ no: r.no, seconds: r.seconds, wrong: [...r.wrong].map(Number), nudges: r.checks }), backs: r.backs, late: r.late }));
  }

  /** What grading needs: each player's first go at each puzzle, the players renumbered so the export names nobody. */
  async grading(): Promise<{ plays: GradingRow[]; puzzles: PuzzleRow[] }> {
    const pool = this.db()!;
    const plays = await pool.query<GradingRow>(
      `select no, 'p' || dense_rank() over (order by who) as player, seconds, backs, checks from (
         select distinct on (puzzle_no, coalesce(user_id, player)) puzzle_no as no, coalesce(user_id, player) as who, seconds, backs, checks, finished_at
         from last_ten_plays where not imported order by puzzle_no, coalesce(user_id, player), started_at
       ) firsts where finished_at is not null and seconds between 5 and 3600 order by no limit 200000`
    );
    const puzzles = await pool.query<PuzzleRow>(
      `select puzzle_no as no, count(*)::int as started, count(finished_at)::int as solved, (count(*) filter (where backs = 0 and checks = 0))::int as clean
       from last_ten_plays where not imported group by puzzle_no order by puzzle_no`
    );
    return { plays: plays.rows, puzzles: puzzles.rows };
  }

  async puzzles(): Promise<PuzzleTotals[]> {
    return (await this.db()!.query<PuzzleTotals>(`select puzzle_no as no, ${TOTALS} from last_ten_plays where not imported group by puzzle_no order by puzzle_no desc`)).rows;
  }

  /** The ones who have solved most, then the latest. Guests have no name, and members only one they chose. */
  async players(): Promise<PlayerTotals[]> {
    return (await this.db()!.query<PlayerTotals>(
      `select case when u.name_confirmed then u.settings->>'playerName' end as name, u.id is not null as member, t.started, t.solved, t.clean, t.backs, t.checks, t.seconds, t.last
       from (select coalesce(user_id, player) as who, max(started_at) as last, ${TOTALS} from last_ten_plays where not imported group by 1) t
       left join users u on u.id = t.who order by t.solved desc, t.last desc limit $1`, [MOST_PLAYERS]
    )).rows;
  }

  /** Addresses go after two days, games guests never finished after 30, and what guests played after 400. */
  async sweep(now = Date.now()): Promise<void> {
    const pool = this.db();
    if (!pool) return;
    try {
      await pool.query('delete from last_ten_addresses where puzzle_no < $1', [lastTenToday(now) - 1]);
      await pool.query('delete from last_ten_plays where user_id is null and (started_at < $1 or (finished_at is null and started_at < $2))',
        [new Date(now - GUEST_DAYS * 86_400_000), new Date(now - UNFINISHED_DAYS * 86_400_000)]);
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      this.log('warn', 'last_ten.sweep_failed', { code: typeof code === 'string' ? code : 'unknown' });
    }
  }
}

/** Without a configured secret the hashes only have to agree for as long as the server runs. */
export const playSecret = (env: NodeJS.ProcessEnv): string => env.AUTH_STATE_SECRET?.trim() || randomUUID();
