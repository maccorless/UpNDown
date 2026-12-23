import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LastTenCounts, bandOf, medianSeconds, summarise, type CountRow } from '../src/last-ten/counts.js';
import { migrate } from '../src/db/migrate.js';
import { lastTenRig, onDay, type LastTenRig } from './helpers/last-ten.js';

const STATS = 'stats-key-0123456789abc';
const bearer = { authorization: `Bearer ${STATS}` };

describe('counting over HTTP', () => {
  let rig: LastTenRig;
  afterEach(() => rig.stop());

  it('is off by default: says 204 to anything and keeps nothing', async () => {
    rig = await lastTenRig({ day: 40, env: { LAST_TEN_STATS_KEY: STATS } });
    expect((await rig.send('POST', '/api/last-ten/count', { event: 'finish', place: 'site', no: 40, seconds: 90 })).status).toBe(204);
    expect((await rig.send('POST', '/api/last-ten/count', 'not json')).status).toBe(204);
    const counts = (await rig.get('/api/last-ten/counts', bearer)).json();
    expect(counts.counting).toBe(false);
    expect(counts.totals).toEqual({ start: 0, finish: 0, share: 0, visit: 0, nextDay: 0, nextWeek: 0 });
    expect(counts.puzzles).toEqual([]);
  });

  it.each(['true', '1', 'ON', ''])('stays off when LAST_TEN_COUNTING is "%s"', async (value) => {
    rig = await lastTenRig({ day: 40, env: { LAST_TEN_COUNTING: value } });
    expect((await rig.get('/api/last-ten/today')).json().counting).toBe(false);
  });

  it('adds to the day\'s totals, and logs nothing about it', async () => {
    rig = await lastTenRig({ day: 40, env: { LAST_TEN_COUNTING: 'on', LAST_TEN_STATS_KEY: STATS } });
    expect((await rig.get('/api/last-ten/today')).json().counting).toBe(true);
    const before = rig.logs.length;
    const post = (body: unknown) => rig.send('POST', '/api/last-ten/count', body, { origin: 'https://play.example', 'x-forwarded-for': '203.0.113.7' });
    for (const body of [{ event: 'start', place: 'site', no: 40 }, { event: 'start', place: 'embed', no: 40 }, { event: 'finish', place: 'site', no: 40, seconds: 100 }, { event: 'share', place: 'site', no: 40 }]) {
      const reply = await post(body);
      expect(reply.status).toBe(204);
      expect(reply.headers['set-cookie']).toBeUndefined();
    }
    expect(rig.logs).toHaveLength(before);
    const counts = (await rig.get('/api/last-ten/counts', bearer)).json();
    expect(counts).toMatchObject({ counting: true, storage: 'memory', totals: { start: 2, finish: 1, share: 1 }, rates: { finishRate: 0.5, visitsPerShare: 0 } });
    expect(counts.days).toHaveLength(1);
    expect(counts.days[0].day).toBe('2027-01-29');
    expect(counts.puzzles).toEqual([{ no: 40, start: 2, finish: 1, finishRate: 0.5, medianSeconds: 105, times: [0, 0, 0, 1, 0, 0, 0, 0] }]);
  });

  it('refuses what is not a count, including one of a coming puzzle or with anything extra', async () => {
    rig = await lastTenRig({ day: 40, env: { LAST_TEN_COUNTING: 'on', LAST_TEN_STATS_KEY: STATS } });
    const good = { event: 'start', place: 'site', no: 40 };
    for (const bad of ['{', {}, { ...good, no: 41 }, { ...good, no: 38 }, { ...good, place: 'reddit' }, { ...good, no: 0 }, { ...good, event: 'login' }, { ...good, place: 'elsewhere' }, { ...good, id: 'someone' }, { ...good, event: 'finish', seconds: 99_999 }]) {
      const reply = await rig.send('POST', '/api/last-ten/count', bad);
      expect(reply.status).toBe(400);
      expect(reply.text).not.toMatch(/ at |node_modules/);
    }
    expect((await rig.send('POST', '/api/last-ten/count', { ...good, event: 'x'.repeat(2000) })).status).toBe(413);
    expect((await rig.send('POST', '/api/last-ten/count', good, { origin: 'https://someone.example' })).status).toBe(500);
    expect((await rig.get('/api/last-ten/counts', bearer)).json().totals.start).toBe(0);
  });

  it('takes a count of yesterday\'s puzzle, says how many came too fast, and never locks the owner out', async () => {
    rig = await lastTenRig({ day: 40, env: { LAST_TEN_COUNTING: 'on', LAST_TEN_STATS_KEY: STATS } });
    const post = () => rig.send('POST', '/api/last-ten/count', { event: 'finish', place: 'site', no: 39, seconds: 9 });
    const said: number[] = [];
    for (let i = 0; i < 21; i += 1) said.push(...(await Promise.all(Array.from({ length: 50 }, post))).map((r) => r.status));
    expect([said.filter((s) => s === 204).length, said.filter((s) => s === 429).length]).toEqual([1000, 50]);
    let wrong = 0;
    for (let i = 0; i < 40; i += 1) wrong = (await rig.get('/api/last-ten/counts', { authorization: 'Bearer nope' })).status;
    expect(wrong).toBe(429);
    expect((await rig.get('/api/last-ten/counts', bearer)).json()).toMatchObject({ refused: 50, totals: { finish: 1000 } });
  });

  it('shows the totals only to someone with the key, and hides the page when there is none', async () => {
    rig = await lastTenRig({ day: 40, env: { LAST_TEN_COUNTING: 'on', LAST_TEN_STATS_KEY: STATS } });
    expect((await rig.get('/api/last-ten/counts')).status).toBe(401);
    expect((await rig.get('/api/last-ten/counts', { authorization: `Bearer ${STATS}x` })).status).toBe(401);
    expect((await rig.get(`/api/last-ten/counts?key=${STATS}`)).status).toBe(401);
    for (const key of [undefined, 'short']) {
      await rig.stop();
      rig = await lastTenRig({ day: 40, env: { LAST_TEN_COUNTING: 'on', LAST_TEN_STATS_KEY: key } });
      expect((await rig.get('/api/last-ten/counts', { authorization: `Bearer ${key ?? ''}` })).status).toBe(404);
    }
  });
});

describe('what the totals say', () => {
  const row = (day: string, event: CountRow['event'], n: number, place: CountRow['place'] = 'site', no = 1): CountRow => ({ day, no, event, place, n });

  it('measures a return against the day it returns from', () => {
    const s = summarise([
      row('2027-01-01', 'finish', 10), row('2027-01-02', 'finish', 20), row('2027-01-03', 'finish', 40),
      row('2027-01-02', 'nextDay', 5), row('2027-01-03', 'nextDay', 4), row('2027-01-04', 'nextDay', 1), row('2027-01-08', 'nextWeek', 2)
    ], [], '2027-01-04');
    expect(s.days.map((d) => d.nextDayRate)).toEqual([0.5, 0.2, null, null, null]);
    // 2 January's 20 and 1 January's 10 can be judged; the 3rd's return day is not over yet.
    expect(s.rates.nextDay).toBe(0.3);
    expect(s.rates.nextWeek).toBeNull();
    expect(summarise([row('2027-01-01', 'finish', 10), row('2027-01-08', 'nextWeek', 2)], [], '2027-01-09').rates.nextWeek).toBe(0.2);
  });

  it('counts a day nobody came back to as nought, not as unknown', () => {
    expect(summarise([row('2027-01-01', 'finish', 10)], [], '2027-01-05').rates.nextDay).toBe(0);
  });

  it('keeps places apart', () => {
    const s = summarise([row('2027-01-01', 'share', 10), row('2027-01-01', 'visit', 5), row('2027-01-01', 'share', 10, 'reddit'), row('2027-01-01', 'visit', 1, 'reddit')], [], '2027-01-02');
    expect(s.rates.visitsPerShare).toBe(0.3);
    expect(s.places.site!.rates.visitsPerShare).toBe(0.5);
    expect(s.places.reddit!.rates.visitsPerShare).toBe(0.1);
    expect(s.places.embed!.rates.visitsPerShare).toBeNull();
  });

  it('puts times in bands and finds the middle one', () => {
    expect([0, 29, 30, 119, 120, 599, 600, 5999].map(bandOf)).toEqual([0, 0, 1, 3, 4, 6, 7, 7]);
    expect(medianSeconds([0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(medianSeconds([1, 1, 1, 1, 0, 0, 0, 0])).toBe(60);
    expect(medianSeconds([0, 0, 0, 4, 0, 0, 0, 0])).toBe(105);
    expect(medianSeconds([0, 0, 0, 0, 0, 0, 0, 3])).toBe(600);
  });
});

describe('when the database does not take them', () => {
  it('keeps the totals and says so without details', async () => {
    const log = vi.fn();
    const broken = { connect: async () => { throw Object.assign(new Error('password=secret'), { code: '57P01' }); }, query: async () => { throw new Error('down'); } } as unknown as pg.Pool;
    let pool: pg.Pool | undefined = broken;
    const counts = new LastTenCounts(() => pool, log);
    counts.record({ event: 'start', place: 'site', no: 1 }, onDay(1));
    await counts.flush();
    expect(log).toHaveBeenCalledWith('warn', 'last_ten.counts_not_saved', { code: '57P01' });
    await expect(counts.read('2026-01-01')).rejects.toThrow();
    pool = undefined;
    expect((await counts.read('2026-01-01')).counts).toEqual([{ day: '2026-12-21', no: 1, event: 'start', place: 'site', n: 1 }]);
    await counts.stop();
  });
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('counting in Postgres', () => {
  const schema = `lt_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  let admin: pg.Pool;
  let pool: pg.Pool;
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query(`create schema ${schema}`);
    pool = new pg.Pool({ connectionString: url, max: 3, options: `-c search_path=${schema}` });
    await migrate(pool);
  });
  afterAll(async () => {
    await pool.end();
    await admin.query(`drop schema ${schema} cascade`);
    await admin.end();
  });

  it('adds two servers\' totals together, and holds nothing but totals', async () => {
    const log = vi.fn();
    const servers = [new LastTenCounts(() => pool, log), new LastTenCounts(() => pool, log)];
    for (const server of servers) {
      for (let i = 0; i < 3; i += 1) server.record({ event: 'finish', place: 'embed', no: 2, seconds: 95 }, onDay(2));
      server.record({ event: 'visit', place: 'site', no: 1 }, onDay(2, '23:59:59'));
    }
    await Promise.all(servers.map((s) => s.flush()));
    await servers[0]!.flush();
    servers[0]!.record({ event: 'visit', place: 'site', no: 1 }, onDay(3));
    expect(log).not.toHaveBeenCalled();
    expect(await servers[0]!.read('2026-12-22')).toEqual({
      counts: [
        { day: '2026-12-22', no: 1, event: 'visit', place: 'site', n: 2 },
        { day: '2026-12-22', no: 2, event: 'finish', place: 'embed', n: 6 },
        { day: '2026-12-23', no: 1, event: 'visit', place: 'site', n: 1 }
      ],
      times: [{ no: 2, band: 3, n: 6 }]
    });
    expect((await servers[0]!.read('2026-12-23')).counts).toHaveLength(1);
    for (const server of servers) await server.stop();
    const columns = await pool.query<{ column_name: string }>("select distinct column_name from information_schema.columns where table_schema = $1 and table_name in ('last_ten_counts', 'last_ten_times')", [schema]);
    expect(columns.rows.map((r) => r.column_name).sort()).toEqual(['band', 'day', 'event', 'n', 'place', 'puzzle_no']);
  });
});
