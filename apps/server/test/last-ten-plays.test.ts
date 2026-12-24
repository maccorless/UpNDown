import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import pg from 'pg';
import { solveLastTen } from '@upndown/engine';
import { unpackLastTen, type LastTenBoard } from '@upndown/shared-types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '../src/db/migrate.js';
import { mountLastTen } from '../src/last-ten/mount.js';
import { networkOf, playerNetwork } from '../src/last-ten/address.js';
import { loadLastTenBank } from '../src/last-ten/bank.js';
import { LastTenPlays, MOST_FROM_NETWORK } from '../src/last-ten/plays.js';
import { onDay } from './helpers/last-ten.js';

describe('the network an address is in', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'], ['::ffff:203.0.113.7', '203.0.113.7'],
    ['2001:db8:1:2:aaaa:bbbb:cccc:dddd', '2001:db8:1:2::/64'], ['2001:DB8:1:2::9', '2001:db8:1:2::/64'], ['2001:0db8:0001:0002::1', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'], ['::1', '0:0:0:0::/64'], ['fe80::1%eth0', 'fe80:0:0:0::/64']
  ])('%s is in %s', (address, network) => expect(networkOf(address)).toBe(network));
});

describe('the connection a player is on', () => {
  const seen = (headers: Record<string, string>, hops = 5, remoteAddress = '100.64.0.3') => playerNetwork({ headers, socket: { remoteAddress } } as never, hops);
  it('is what Cloudflare or Railway says, never one of their own addresses', () => {
    expect(seen({ 'cf-connecting-ip': '203.0.113.7', 'x-real-ip': '172.68.1.1', 'x-forwarded-for': '172.68.1.1, 152.233.0.1' })).toBe('203.0.113.7');
    expect(seen({ 'cf-connecting-ip': '2001:db8:1:2::9', 'x-real-ip': '172.68.1.1' })).toBe('2001:db8:1:2::/64');
    expect(seen({ 'x-real-ip': '203.0.113.8', 'x-forwarded-for': '203.0.113.8' })).toBe('203.0.113.8');
  });
  it('takes Cloudflare\'s header only from Cloudflare', () => {
    expect(seen({ 'cf-connecting-ip': '203.0.113.7', 'x-real-ip': '198.51.100.9' })).toBe('198.51.100.9');
    expect(seen({ 'cf-connecting-ip': '203.0.113.7' })).toBeNull();
    // From somebody's program inside Cloudflare, a padded chain names nobody either.
    expect(seen({ 'cf-connecting-ip': '2a06:98c0:3600::103', 'x-real-ip': '172.68.1.1', 'x-forwarded-for': '203.0.113.7, 1.1.1.1, 1.1.1.1, 1.1.1.1, 1.1.1.1' })).toBeNull();
  });
  it('is unknown when all there is belongs to a proxy or a private network', () => {
    expect(seen({ 'x-real-ip': '172.68.1.1', 'x-forwarded-for': '172.68.1.1' })).toBeNull();
    expect(seen({ 'cf-connecting-ip': 'nonsense' })).toBeNull();
    expect(seen({}, 0, '::1')).toBeNull();
    expect(seen({}, 0, '::ffff:10.0.0.4')).toBeNull();
  });
  it('takes nobody\'s word for it where there is no proxy', () => {
    expect(seen({ 'cf-connecting-ip': '203.0.113.7', 'x-real-ip': '203.0.113.8' }, 0, '198.51.100.4')).toBe('198.51.100.4');
  });
});

describe('a server without the key', () => {
  const load = (NODE_ENV: string) => loadLastTenBank({ LAST_TEN_DIR: path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures'), NODE_ENV }, () => undefined)!;
  it('runs out in production, and repeats what it has for a developer', () => {
    expect(load('production').any(43)).toBeNull();
    expect(load('development').any(43)).toMatchObject({ no: 43, date: '2027-02-01', up: load('production').any(1)!.up });
  });
});

const zeros = Array<number>(10).fill(0);
const STATS = 'stats-key-0123456789abc';

// Needs a real Postgres (CI service container). Set TEST_DATABASE_URL to run locally.
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('plays by player, against Postgres', () => {
  const schema = `t_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  let admin: pg.Pool;
  let pool: pg.Pool;
  let base: string;
  let stop: () => Promise<void>;
  let database = true;
  let owned = true;
  // The signed-in account is whatever the test puts in the cookie.
  const call = async (method: string, route: string, body?: unknown, { ip = '203.0.113.1', user, player, key }: { ip?: string; user?: string; player?: string; key?: string } = {}) => {
    const reply = await fetch(`${base}/api/last-ten/${route}`, {
      method, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(user ? { cookie: user } : {}), ...(player ? { 'x-last-ten-player': player } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}) }
    });
    const text = await reply.text();
    return { status: reply.status, json: text ? JSON.parse(text) : null };
  };
  const answers = new Map<number, string[]>();
  const answer = async (no: number): Promise<string[]> => {
    if (!answers.has(no)) {
      const { json } = await call('GET', String(no));
      answers.set(no, solveLastTen(unpackLastTen(json.puzzle.puzzle)!)!.map((p) => `${p.card}${p.pile === 'up' ? 'u' : 'd'}`));
    }
    return answers.get(no)!;
  };
  // One player's start and finish, `took` seconds apart by the server's clock.
  const solve = async (no: number, took: number, { player = randomUUID() as string, ip, user, backs = 0, checks = 0, begun = false }: { player?: string; ip?: string; user?: string; backs?: number; checks?: number; begun?: boolean } = {}) => {
    const plays = await answer(no);
    const who = { ...(ip ? { ip } : {}), ...(user ? { user } : {}) };
    const from = Date.now();
    expect((await call('POST', 'start', { player, no, place: 'site', begun }, who)).status).toBe(204);
    vi.setSystemTime(from + took * 1000);
    const reply = await call('POST', 'finish', { player, no, seconds: took, plays, wrong: zeros, backs, checks }, who);
    expect(reply.status).toBe(200);
    vi.setSystemTime(from);
    return reply.json as LastTenBoard;
  };
  const account = async (name: string | null): Promise<string> =>
    (await pool.query('insert into users (settings, name_confirmed) values ($1, $2) returning id', [JSON.stringify(name ? { playerName: name } : {}), name !== null])).rows[0].id as string;

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query(`create schema ${schema}`);
    pool = new pg.Pool({ connectionString: url, max: 5, options: `-c search_path=${schema}` });
    await migrate(pool);
    const app = express();
    const pass: express.RequestHandler = (_req, _res, next) => next();
    const lastTen = mountLastTen(app, {
      env: { LAST_TEN_DIR: path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures'), LAST_TEN_STATS_KEY: STATS, AUTH_STATE_SECRET: 'x'.repeat(40) },
      log: () => undefined, trustedProxyHops: 1, allowedOrigins: [], clientDistDir: undefined, cors: pass, legacyRedirect: pass,
      pool: () => (database ? pool : undefined), userOf: async (cookie) => cookie ?? null, ownerOf: async (cookie) => (owned ? cookie === 'the-owner' : null)
    } as Parameters<typeof mountLastTen>[1]);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => { server.once('listening', resolve); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    stop = async () => { await lastTen.stop(); await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }); };
  });
  afterAll(async () => {
    await stop();
    await pool.end();
    await admin.query(`drop schema ${schema} cascade`);
    await admin.end();
  });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: onDay(20) });
    database = true;
    await pool.query('truncate last_ten_plays, last_ten_addresses, users cascade');
  });
  afterEach(() => { vi.useRealTimers(); });

  it('takes today\'s solve that arrives with an account as its connection\'s play', async () => {
    const ada = await account('Ada Lovelace');
    const today = [{ code: '20-90-0000000000-0', backs: 1, late: false }];
    expect((await call('POST', 'account', { player: randomUUID(), results: today }, { user: ada, ip: '203.0.113.50' })).status).toBe(200);
    // The same person, in a private window.
    expect(await solve(20, 31, { ip: '203.0.113.50' })).toMatchObject({ top: [], mine: { bar: 'address' } });
    // Opening the page again from somewhere else does not use up that connection too.
    await call('POST', 'account', { player: randomUUID(), results: today }, { user: ada, ip: '203.0.113.51' });
    expect((await solve(20, 40, { ip: '203.0.113.51' })).mine).toEqual({ place: 1, seconds: 40 });
    // An earlier day's result claims nothing today.
    await call('POST', 'account', { player: randomUUID(), results: [{ code: '19-90-0000000000-0', backs: 0, late: false }] }, { user: await account('Bob Stone'), ip: '203.0.113.52' });
    expect((await solve(20, 50, { ip: '203.0.113.52' })).mine).toEqual({ place: 2, seconds: 50 });
  });

  it('shows the statistics to the owner, and nothing of them to anyone else', async () => {
    const page = async (cookie?: string, query = '') => {
      const reply = await fetch(`${base}/daily/stats${query}`, { headers: { 'x-forwarded-for': '203.0.113.9', ...(cookie ? { cookie } : {}) } });
      return { status: reply.status, headers: reply.headers, text: await reply.text() };
    };
    const ada = await account('<b>Ada</b> & Co');
    await solve(20, 61, { ip: '198.51.100.1', user: ada });
    await solve(20, 45, { ip: '198.51.100.2', backs: 3, checks: 1 });
    for (const cookie of [undefined, ada, 'the-owner-not']) {
      const no = await page(cookie);
      expect([no.status, no.headers.get('cache-control')]).toEqual([403, 'private, no-store']);
      expect(no.text).not.toMatch(/<table|Ada|1:01|Started/);
    }
    const mine = await page('the-owner', '?days=7');
    expect(mine.status).toBe(200);
    expect(mine.headers.get('cache-control')).toBe('private, no-store');
    expect(mine.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(mine.text).toContain('<a href="?days=7" aria-current="page">');
    expect(mine.text).toContain('<th scope="row">20</th><td class="l">Jan\u00a09</td><td class="l">');
    expect(mine.text).toContain('<td>2</td><td>2</td><td>1</td><td>1.5</td><td>0.5</td><td>0:53</td>');
    expect(mine.text).toContain('<th scope="row">Guest</th>');
    // A name is text, whatever is in it. No later puzzle is on the page.
    expect(mine.text).not.toMatch(/<b>Ada|<script/);
    expect(mine.text).toContain('Ada');
    owned = false;
    const nobody = await page('the-owner');
    owned = true;
    expect(nobody.status).toBe(403);
    expect(nobody.text).not.toContain('/auth/google');
  });

  it('lists the five fastest without help, by the server\'s clock, named only where a player chose a name', async () => {
    const ada = await account('Ada Lovelace');
    const unnamed = await account(null);
    await solve(20, 61, { ip: '198.51.100.1', user: ada });
    await solve(20, 45, { ip: '198.51.100.2', user: unnamed });
    await solve(20, 30, { ip: '198.51.100.3', backs: 1 });
    await solve(20, 31, { ip: '198.51.100.4', checks: 1 });
    for (const [i, took] of [70, 80, 90].entries()) await solve(20, took, { ip: `198.51.100.${i + 10}` });
    const player = randomUUID();
    const mine = await solve(20, 100, { ip: '198.51.100.20', player });
    expect(mine).toMatchObject({ no: 20, solved: 8, mine: { place: 6, seconds: 100 } });
    expect(mine.top.map((r) => [r.place, r.name, r.seconds, r.me])).toEqual([[1, null, 45, false], [2, 'Ada Lovelace', 61, false], [3, null, 70, false], [4, null, 80, false], [5, null, 90, false]]);
    expect((await call('GET', 'board/20', undefined, { player })).json).toEqual(mine);
    expect((await call('GET', 'board/20')).json.mine).toBeNull();
    expect((await call('GET', 'board/20', undefined, { user: ada })).json.mine).toEqual({ place: 2, seconds: 61 });
    expect((await call('GET', 'board/21')).status).toBe(404);
  });

  it('counts everyone who solved it, listed or not, and says why a second device is not listed', async () => {
    for (let i = 1; i < 4; i += 1) await solve(20, 40, { ip: `198.51.100.${i}`, backs: 1 });
    expect((await call('GET', 'board/20')).json).toEqual({ no: 20, solved: 3, top: [], mine: null });
    const ada = await account('Ada');
    await call('POST', 'start', { player: randomUUID(), no: 20, place: 'site', begun: false }, { user: ada, ip: '198.51.100.8' });
    vi.setSystemTime(Date.now() + 1000);
    expect(await solve(20, 40, { user: ada, ip: '198.51.100.9' })).toMatchObject({ solved: 4, top: [], mine: { bar: 'again' } });
  });

  it('goes by the player\'s clock when the start was slow to arrive', async () => {
    const player = randomUUID();
    await call('POST', 'start', { player, no: 20, place: 'site', begun: false });
    vi.setSystemTime(Date.now() + 30_000);
    expect((await call('POST', 'finish', { player, no: 20, seconds: 42, plays: await answer(20), wrong: zeros, backs: 0, checks: 0 })).json.mine).toEqual({ place: 1, seconds: 42 });
  });

  it('takes one play from an address for each puzzle, claimed at the start, so practising first does not help', async () => {
    const practice = randomUUID();
    await call('POST', 'start', { player: practice, no: 20, place: 'site', begun: false });
    expect((await solve(20, 20)).mine).toEqual({ bar: 'address' });
    // The same home over IPv6: another device's address in the same /64.
    await solve(20, 40, { ip: '2001:db8:1:2::1' });
    expect((await solve(20, 21, { ip: '2001:db8:1:2:ffff::9' })).mine).toEqual({ bar: 'address' });
    vi.setSystemTime(onDay(21));
    expect((await solve(21, 25)).mine).toEqual({ place: 1, seconds: 25 });
    const kept = await pool.query("select encode(address_hash, 'escape') as h from last_ten_addresses");
    expect(kept.rows).toHaveLength(3);
    expect(JSON.stringify(kept.rows)).not.toContain('203.0.113');
  });

  it('holds nobody to an address it cannot tell, and tells the asker what it sees', async () => {
    expect((await solve(20, 40, { ip: '172.68.1.1' })).mine).toEqual({ place: 1, seconds: 40 });
    expect((await solve(20, 50, { ip: '172.68.1.1' })).mine).toEqual({ place: 2, seconds: 50 });
    expect((await call('GET', 'address')).json).toEqual({ address: '203.0.113.1' });
    expect((await call('GET', 'address', undefined, { ip: '172.68.1.1' })).json).toEqual({ address: null });
  });

  it('bars a second go by the same account, a game already begun, one of an earlier day, and a time nobody could make', async () => {
    const ada = await account('Ada');
    await solve(20, 60, { ip: '198.51.100.1', user: ada, checks: 1 });
    vi.setSystemTime(Date.now() + 90_000);
    const again = await solve(20, 20, { ip: '198.51.100.2', user: ada });
    expect(again.top).toEqual([]);
    expect(again.mine).toEqual({ bar: 'help' });
    expect((await solve(20, 60, { ip: '198.51.100.3', begun: true })).mine).toEqual({ bar: 'begun' });
    expect((await solve(19, 60, { ip: '198.51.100.4' })).mine).toEqual({ bar: 'late', would: 1 });
    expect((await solve(20, 6, { ip: '198.51.100.5' })).mine).toEqual({ bar: 'quick' });
    // Begun before midnight: an hour's grace, then the day is over.
    vi.setSystemTime(onDay(20, '23:59:00'));
    expect((await solve(20, 600, { ip: '198.51.100.6' })).mine).toEqual({ place: 1, seconds: 600 });
    expect((await solve(20, 4000, { ip: '198.51.100.7' })).mine).toEqual({ bar: 'late', would: 2 });
  });

  it('says where a later play of an earlier day would have placed, keeps it, and leaves that day\'s list alone', async () => {
    for (const [i, took] of [40, 60].entries()) await solve(20, took, { ip: `198.51.100.${i + 1}` });
    vi.setSystemTime(onDay(23));
    const ada = await account('Ada Lovelace');
    const late = await solve(20, 50, { ip: '198.51.100.3', user: ada });
    expect(late).toMatchObject({ solved: 3, mine: { bar: 'late', would: 2 } });
    expect(late.top.map((r) => r.seconds)).toEqual([40, 60]);
    expect((await call('GET', 'board/20', undefined, { user: ada })).json.mine).toEqual({ bar: 'late', would: 2 });
    // Other late plays are not competition, and one with help would not have been listed at all.
    expect((await solve(20, 55, { ip: '198.51.100.4' })).mine).toEqual({ bar: 'late', would: 2 });
    expect((await solve(20, 30, { ip: '198.51.100.5', backs: 1 })).mine).toEqual({ bar: 'help' });
    expect((await solve(20, 5, { ip: '198.51.100.6' })).mine).toEqual({ bar: 'late' });
    expect((await pool.query('select 1 from last_ten_plays where puzzle_no = 20 and finished_at is not null')).rowCount).toBe(6);
  });

  it('refuses a finish that is not the answer, was never started or is of a coming day, and keeps the first', async () => {
    const plays = await answer(20);
    const player = randomUUID();
    const finish = { player, no: 20, seconds: 60, plays, wrong: zeros, backs: 0, checks: 0 };
    expect((await call('POST', 'finish', finish)).status).toBe(400);
    await call('POST', 'start', { player, no: 20, place: 'site', begun: false });
    expect((await call('POST', 'finish', { ...finish, plays: [...plays].reverse() })).status).toBe(400);
    expect((await call('POST', 'finish', { ...finish, name: 'x' })).status).toBe(400);
    expect((await call('POST', 'start', { player, no: 21, place: 'site', begun: false })).status).toBe(400);
    vi.setSystemTime(Date.now() + 60_000);
    expect((await call('POST', 'finish', finish)).json.mine).toEqual({ place: 1, seconds: 60 });
    vi.setSystemTime(Date.now() + 60_000);
    expect((await call('POST', 'finish', { ...finish, seconds: 12 })).json.mine).toEqual({ place: 1, seconds: 60 });
  });

  it('keeps an account\'s days: this browser\'s plays, results from before, and what other devices played', async () => {
    const ada = await account('Ada');
    const phone = randomUUID();
    const laptop = randomUUID();
    await solve(18, 50, { player: phone, backs: 2 });
    await solve(20, 40, { player: phone });
    expect((await call('POST', 'account', { player: phone, results: [] })).status).toBe(401);
    const old = [{ code: '3-88-0100000000-1', backs: 1, late: false }, { code: '20-1-0000000000-0', backs: 0, late: false }, { code: '33-9-0000000000-0', backs: 0, late: false }];
    expect((await call('POST', 'account', { player: phone, results: old }, { user: ada })).json.results).toEqual([
      { code: '3-88-0100000000-1', backs: 1, late: false }, { code: '18-50-0000000000-0', backs: 2, late: true }, { code: '20-40-0000000000-0', backs: 0, late: false }
    ]);
    // A second device brings its own, and does not replace what is there. Nor does it reach the list or the grading.
    const all = (await call('POST', 'account', { player: laptop, results: [{ code: '4-70-0000000000-0', backs: 0, late: true }, { code: '3-5-0000000000-0', backs: 0, late: false }] }, { user: ada })).json.results;
    expect(all.map((r: { code: string; late: boolean }) => [r.code, r.late])).toEqual([['3-88-0100000000-1', false], ['4-70-0000000000-0', true], ['18-50-0000000000-0', true], ['20-40-0000000000-0', false]]);
    expect((await call('GET', 'board/3')).json).toMatchObject({ top: [], solved: 0 });
    // Another account in the same browser does not take the first one's plays.
    const bob = await account('Bob');
    expect((await call('POST', 'account', { player: phone, results: [] }, { user: bob })).json.results).toEqual([]);
    // Deleting the account deletes its plays.
    await pool.query('delete from users where id = $1', [ada]);
    expect((await pool.query('select 1 from last_ten_plays')).rowCount).toBe(0);
  });

  it('hands grading every first play without saying whose, only to the key', async () => {
    const people = [randomUUID(), randomUUID()];
    for (const [i, player] of people.entries()) for (const no of [18, 19, 20]) await solve(no, (i + 1) * (no === 19 ? 200 : 50), { player, ip: `198.51.100.${i + 1}`, checks: no === 19 ? 1 : 0 });
    await call('POST', 'start', { player: randomUUID(), no: 20, place: 'embed', begun: false });
    expect((await call('GET', 'grading', undefined, { key: 'nope' })).status).toBe(401);
    const { status, json } = await call('GET', 'grading', undefined, { key: STATS });
    expect(status).toBe(200);
    expect(json).toMatchObject({ players: 2, plays: 6 });
    expect(json.puzzles.map((p: { no: number; started: number; solved: number; clean: number; medianSeconds: number }) => [p.no, p.started, p.solved, p.clean, p.medianSeconds])).toEqual([[18, 2, 2, 2, 75], [19, 2, 2, 0, 300], [20, 3, 2, 2, 75]]);
    expect(json.puzzles[1].measured).toBeGreaterThan(json.puzzles[0].measured);
    for (const player of people) expect(JSON.stringify(json)).not.toContain(player);
  });

  it('keeps only so many new games from one connection in a day, and drops what guests never finished', async () => {
    const plays = new LastTenPlays(() => pool, 'secret', () => undefined);
    const start = (network: string, player: string = randomUUID(), now = Date.now()) => plays.start({ player, no: 19, place: 'site', begun: false }, network, null, now);
    const rows = async () => (await pool.query('select 1 from last_ten_plays')).rowCount;
    const first = randomUUID();
    await start('a', first);
    for (let i = 0; i < MOST_FROM_NETWORK + 20; i += 1) await start('a');
    await start('a', first);
    expect(await rows()).toBe(MOST_FROM_NETWORK);
    // Others are not affected, and tomorrow it may again.
    await start('b');
    await start('a', randomUUID(), onDay(21));
    expect(await rows()).toBe(MOST_FROM_NETWORK + 2);
    await plays.finish({ player: first, no: 19, seconds: 60, plays: [], wrong: zeros, backs: 0, checks: 0 }, null, Date.now());
    await plays.sweep(onDay(49));
    expect(await rows()).toBe(MOST_FROM_NETWORK + 2);
    await plays.sweep(onDay(52));
    expect(await rows()).toBe(1);
    plays.stop();
  });

  it('never locks the owner out, however many others ask', async () => {
    const ask = async (cookie?: string) => (await fetch(`${base}/daily/stats`, { headers: { 'x-forwarded-for': '203.0.113.77', ...(cookie ? { cookie } : {}) } })).status;
    for (let i = 0; i < 60; i += 1) expect(await ask()).toBe(403);
    expect(await ask()).toBe(429);
    expect(await ask('the-owner')).toBe(200);
  });

  it('forgets addresses after two days and guests after 400, and says nothing without a database', async () => {
    const plays = new LastTenPlays(() => pool, 'secret', () => undefined);
    await solve(20, 60);
    await plays.sweep(onDay(21));
    expect((await pool.query('select 1 from last_ten_addresses')).rowCount).toBe(1);
    await plays.sweep(onDay(22));
    expect((await pool.query('select 1 from last_ten_addresses')).rowCount).toBe(0);
    expect((await pool.query('select 1 from last_ten_plays')).rowCount).toBe(1);
    await plays.sweep(onDay(421));
    expect((await pool.query('select 1 from last_ten_plays')).rowCount).toBe(0);
    plays.stop();
    database = false;
    expect((await call('GET', 'board/20')).status).toBe(204);
    expect((await call('POST', 'start', { player: randomUUID(), no: 20, place: 'site', begun: false })).status).toBe(204);
  });
});
