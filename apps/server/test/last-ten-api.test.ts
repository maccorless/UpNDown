import { randomBytes } from 'node:crypto';
import { packLastTenResult } from '@upndown/shared-types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lastTenRig, onDay, packedPuzzle, type LastTenRig } from './helpers/last-ten.js';

let rig: LastTenRig;
afterEach(() => rig.stop());
const maxAge = (header: string | undefined): number => Number(/max-age=(\d+)/.exec(header ?? '')?.[1] ?? NaN);

describe('the puzzle of the day', () => {
  it('is the one numbered for the UTC date, and says when the next one comes', async () => {
    rig = await lastTenRig({ day: 40 });
    const reply = await rig.get('/api/last-ten/today');
    expect(reply.status).toBe(200);
    expect(reply.json()).toEqual({ today: { no: 40, date: '2027-01-29', grade: 4, puzzle: packedPuzzle(40) }, counting: false, now: onDay(40), nextAt: onDay(41, '00:00:00') });
  });

  it('changes at UTC midnight and is never kept past it', async () => {
    rig = await lastTenRig({ day: 40 });
    expect(maxAge((await rig.get('/api/last-ten/today')).headers['cache-control'])).toBe(300);
    vi.setSystemTime(onDay(40, '23:59:50'));
    for (const path of ['/api/last-ten/today', '/api/last-ten/40', '/api/last-ten/3', '/feed/last-ten.json']) {
      expect(maxAge((await rig.get(path)).headers['cache-control'])).toBeLessThanOrEqual(10);
    }
    vi.setSystemTime(onDay(41, '00:00:00'));
    expect((await rig.get('/api/last-ten/today')).json().today.no).toBe(41);
  });

  it('gives any day up to today', async () => {
    rig = await lastTenRig({ day: 40 });
    expect((await rig.get('/api/last-ten/1')).json()).toEqual({ puzzle: { no: 1, date: '2026-12-21', grade: 1, puzzle: packedPuzzle(1) } });
    expect((await rig.get('/api/last-ten/40')).status).toBe(200);
  });
});

describe('coming puzzles', () => {
  // 41 exists, 101 is past the end of the bank. If their answers differ in any way, someone can learn what is coming.
  it('answer exactly like puzzles that do not exist, everywhere', async () => {
    rig = await lastTenRig({ day: 40, env: { LAST_TEN_FEED_KEYS: 'paper:abcdefghij0123456789' } });
    const code = (no: number): string => packLastTenResult({ no, seconds: 60, wrong: Array(10).fill(0), nudges: 0 });
    const strip = (r: Awaited<ReturnType<LastTenRig['get']>>) => ({ status: r.status, text: r.text, headers: { ...r.headers, date: '' } });
    for (const path of [(no: number) => `/api/last-ten/${no}`, (no: number) => `/last-ten/card/day-${no}.png`, (no: number) => `/last-ten/card/${code(no)}.png`]) {
      const coming = strip(await rig.get(path(41)));
      expect(coming.status).toBe(404);
      expect(coming.headers['cache-control']).toBe('no-store');
      expect(coming).toEqual(strip(await rig.get(path(101))));
      expect(coming).toEqual(strip(await rig.get(path(99_999))));
    }
  });

  it('are in no public answer', async () => {
    rig = await lastTenRig({ day: 40 });
    const secrets = Array.from({ length: 60 }, (_, i) => packedPuzzle(41 + i));
    for (const path of ['/api/last-ten/today', '/api/last-ten/41', '/api/last-ten/041', '/api/last-ten/40.9', '/api/last-ten/1e9', '/api/last-ten/-1', '/api/last-ten/0', '/feed/last-ten.json', '/last-ten', '/last-ten/embed', '/last-ten/r/41-60-0000000000-0']) {
      const { text } = await rig.get(path);
      for (const secret of secrets) expect(text).not.toContain(secret);
    }
    for (const odd of ['041', '40.9', '4e1', '-1', '0', '%2041', 'counts', 'x']) expect((await rig.get(`/api/last-ten/${odd}`)).status).toBe(404);
  });
});

describe('unlocking the bank', () => {
  it('knows every puzzle with the right key', async () => {
    rig = await lastTenRig({ day: 90 });
    expect((await rig.get('/api/last-ten/today')).json().today.puzzle).toBe(packedPuzzle(90));
    expect(rig.logs.join('\n')).toContain('"event":"last_ten.ready","puzzles":100');
    expect(rig.logs.join('\n')).not.toContain(rig.keyText);
  });

  it.each([
    ['missing', undefined, 'LAST_TEN_KEY is not set'],
    ['another key', randomBytes(32).toString('base64url'), 'LAST_TEN_KEY does not open the puzzle bank'],
    ['not a key', 'hunter2-hunter2', 'LAST_TEN_KEY is not 32 bytes']
  ])('uses the open weeks when the key is %s, warning once without showing it', async (_name, key, reason) => {
    rig = await lastTenRig({ day: 40, env: { LAST_TEN_KEY: key } });
    expect((await rig.get('/api/last-ten/today')).json().today.puzzle).toBe(packedPuzzle(40));
    const warnings = rig.logs.filter((line) => line.includes('last_ten.'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(reason);
    if (key) expect(rig.logs.join('\n')).not.toContain(key);
  });

  it('says so when the puzzles have run out or there are none, and the rest of the server works', async () => {
    rig = await lastTenRig({ day: 43, env: { LAST_TEN_KEY: undefined } });
    expect((await rig.get('/api/last-ten/today')).status).toBe(503);
    expect((await rig.get('/api/last-ten/42')).status).toBe(200);
    await rig.stop();

    rig = await lastTenRig({ open: null, locked: null });
    const off = await rig.get('/api/last-ten/today');
    expect(off.status).toBe(503);
    expect(off.json().error).toMatch(/not available/);
    expect(off.headers['cache-control']).toBe('no-store');
    expect((await rig.get('/api/last-ten/1')).status).toBe(404);
    expect((await rig.get('/feed/last-ten.json')).status).toBe(503);
    expect((await rig.get('/last-ten')).text).toContain('/last-ten/card/site.png');
    expect((await rig.get('/health')).status).toBe(200);
  });
});

describe('the partner feed', () => {
  const KEYS = { LAST_TEN_FEED_KEYS: 'paper:abcdefghij0123456789, weekly mag:zyxwvutsrq9876543210,short:tooshort,justakeywithnoname12345' };

  it('gives a free sample of up to seven puzzles, all at least a week old', async () => {
    rig = await lastTenRig({ day: 40 });
    const reply = await rig.get('/feed/last-ten.json', { origin: 'https://someone.example' });
    expect(reply.status).toBe(200);
    expect(reply.headers['access-control-allow-origin']).toBe('*');
    expect(reply.headers['access-control-allow-credentials']).toBeUndefined();
    const feed = reply.json();
    expect(feed).toMatchObject({ version: 1, access: 'sample', today: 40 });
    expect(feed.puzzles.map((p: { no: number }) => p.no)).toEqual([27, 28, 29, 30, 31, 32, 33]);
    expect(feed.puzzles[0].stacks.map((s: number[]) => s.length)).toEqual([4, 3, 3]);
    // Every field the feed has is explained in the feed.
    for (const field of Object.keys(feed.puzzles[0])) expect(feed.fields).toHaveProperty([`puzzles[].${field}`]);
  });

  it('has an empty sample in the first week', async () => {
    rig = await lastTenRig({ day: 7 });
    expect((await rig.get('/feed/last-ten.json')).json().puzzles).toEqual([]);
  });

  it('gives a partner last week, today and two weeks ahead, either way the key is sent', async () => {
    rig = await lastTenRig({ day: 40, env: KEYS });
    for (const reply of [await rig.get('/feed/last-ten.json', { authorization: 'Bearer abcdefghij0123456789' }), await rig.get('/feed/last-ten.json?key=zyxwvutsrq9876543210')]) {
      const feed = reply.json();
      expect(feed.access).toBe('partner');
      expect(feed.puzzles.map((p: { no: number }) => p.no)).toEqual(Array.from({ length: 22 }, (_, i) => 33 + i));
      expect(feed.puzzles.find((p: { no: number }) => p.no === 41).picture).toBeNull();
      expect(reply.headers['cache-control']).toMatch(/^private/);
      expect(reply.headers.vary).toMatch(/Authorization/);
    }
    const logs = rig.logs.join('\n');
    expect(logs).toContain('"event":"last_ten.feed","partner":"weekly mag"');
    for (const key of ['abcdefghij0123456789', 'zyxwvutsrq9876543210', 'tooshort', 'justakeywithnoname12345']) expect(logs).not.toContain(key);
  });

  it('refuses a wrong, empty, doubled or unusable key instead of falling back to the sample', async () => {
    rig = await lastTenRig({ day: 40, env: KEYS });
    for (const query of ['?key=abcdefghij012345678', '?key=', '?key=tooshort', '?key=a&key=abcdefghij0123456789', '?key[x]=abcdefghij0123456789']) {
      expect((await rig.get(`/feed/last-ten.json${query}`)).status).toBe(401);
    }
    const refused = await rig.get('/feed/last-ten.json', { authorization: 'Basic abcdefghij0123456789' });
    expect(refused.status).toBe(401);
    expect(refused.headers['access-control-allow-origin']).toBe('*');
    expect(refused.headers['cache-control']).toBe('no-store');
  });

  it('answers 304 when nothing changed, and preflights from any site', async () => {
    rig = await lastTenRig({ day: 40, env: KEYS });
    const { etag } = (await rig.get('/feed/last-ten.json')).headers;
    expect((await rig.get('/feed/last-ten.json', { 'if-none-match': etag! })).status).toBe(304);
    vi.setSystemTime(onDay(41));
    expect((await rig.get('/feed/last-ten.json', { 'if-none-match': etag! })).status).toBe(200);
    const preflight = await rig.send('OPTIONS', '/feed/last-ten.json', undefined, { origin: 'https://someone.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' });
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-headers']).toMatch(/Authorization/);
  });

  it('limits visitors without using up a partner\'s own limit', async () => {
    rig = await lastTenRig({ day: 40, env: KEYS });
    for (let i = 0; i < 60; i += 1) await rig.get('/feed/last-ten.json');
    expect((await rig.get('/feed/last-ten.json')).status).toBe(429);
    expect((await rig.get('/feed/last-ten.json?key=abcdefghij0123456789')).status).toBe(200);
  });

  it('opens nothing else to other sites', async () => {
    rig = await lastTenRig({ day: 40 });
    expect((await rig.get('/api/last-ten/today', { origin: 'https://someone.example' })).status).toBe(500);
    expect((await rig.get('/api/last-ten/today', { origin: 'https://play.example' })).status).toBe(200);
    expect((await rig.get('/health', { origin: 'https://someone.example' })).status).toBe(500);
  });
});
