import { describe, expect, it } from 'vitest';
import { newLastTen, playLastTen, solveLastTen, takeBackLastTen, lastTenPlays, lastTenOnTrack, type LastTenGame } from '@upndown/engine';
import { packLastTenResult, unpackLastTen } from '@upndown/shared-types';
import { lastTenStreak, readSave } from '@last-ten/save.js';
import { createApp } from '../src/server/app.js';
import { openBank } from '../src/server/bank.js';
import { resultsComment } from '../src/server/daily.js';
import { ask, DAY_1, DAY_2, fakePorts, LINES } from './fakes.js';

type Ctx = Parameters<typeof ask>[3];
const ANN: Ctx = { userId: 't2_ann', postData: { n: 2 } };
const setup = (now = DAY_2, lines = LINES) => {
  const fake = fakePorts(now);
  const app = createApp(fake.ports, openBank(lines), () => 'data:image/png;base64,');
  return { ...fake, get: (path: string, c: Ctx) => app(ask('GET', path, '', c)), post: (path: string, body: unknown, c: Ctx) => app(ask('POST', path, body, c)) };
};
const nowOf = (game: LastTenGame, seconds: number) => ({ plays: [...game.plays], wrong: [...game.wrong], nudges: game.nudges, seconds });
// Puzzle `no` one card from the end, and its result.
function played(no: number, seconds = 100, wrongTurn = false) {
  const puzzle = unpackLastTen(LINES[no - 1]!)!;
  let game = newLastTen(puzzle);
  if (wrongTurn) {
    const bad = lastTenPlays(puzzle).map((p) => playLastTen(game, p.card, p.pile)!).find((g) => !lastTenOnTrack(g))!;
    game = takeBackLastTen(bad);
  }
  for (const { card, pile } of solveLastTen(puzzle)!.slice(0, 9)) game = playLastTen(game, card, pile)!;
  return { no, now: nowOf(game, seconds - 0.5), result: packLastTenResult({ no, seconds, wrong: game.wrong, nudges: 0 }) };
}

describe('the puzzle a post shows', () => {
  it('is the post\'s own, whatever day it is, and ends when its day ends', async () => {
    const { get } = setup();
    const today = (await get('/api/today', ANN)).json as Record<string, unknown>;
    expect(today).toMatchObject({ no: 2, date: '2026-12-22', puzzle: LINES[1], nextAt: Date.parse('2026-12-23T00:00:00Z'), signedIn: true });
    expect((await get('/api/today', { ...ANN, postData: { n: 1 } })).json).toMatchObject({ no: 1, puzzle: LINES[0], nextAt: Date.parse('2026-12-22T00:00:00Z') });
    expect((await get('/api/today', { userId: 't2_ann' })).json).toMatchObject({ no: 2 });
  });
  it('is never a coming one, through any door', async () => {
    const { get, post } = setup(DAY_1);
    for (const path of ['/api/today', '/api/results']) {
      const reply = await get(path, ANN);
      expect(reply.status).toBe(404);
      expect(JSON.stringify(reply.json)).not.toContain(LINES[1]);
    }
    expect((await post('/api/save', played(2), ANN)).status).toBe(400);
    expect((await post('/api/count', { no: 2, event: 'start' }, ANN)).status).toBe(400);
    expect((await post('/api/comment', { no: 2 }, ANN)).status).toBe(400);
  });
});

describe('saving', () => {
  it('keeps an unfinished game and gives it back as the game\'s own saved text', async () => {
    const { get, post } = setup();
    const { now } = played(2);
    expect((await post('/api/save', { no: 2, now }, ANN)).json).toEqual({ how: 'saved' });
    const { saved } = (await get('/api/today', ANN)).json as { saved: string };
    expect(readSave(saved).now).toEqual({ no: 2, ...now, backs: 0 });
    expect(((await get('/api/today', { ...ANN, userId: 't2_bob' })).json as { saved: string }).saved).not.toContain('"card"');
  });
  it('counts a result once and never replaces it', async () => {
    const { get, post } = setup();
    const { no, now, result } = played(2, 100);
    expect((await post('/api/save', { no, now, result }, ANN)).json).toEqual({ how: 'finished' });
    const better = played(2, 60);
    expect((await post('/api/save', better, ANN)).json).toEqual({ how: 'already' });
    expect((await get('/api/results', ANN)).json).toEqual({ no: 2, solved: 1, clean: 1, times: [0, 1, 0, 0, 0, 0], mine: result });
  });
  it('refuses what cannot follow from a real game', async () => {
    const { post } = setup();
    const good = played(2, 100, true);
    const save = async (change: object, ctx = ANN) => (await post('/api/save', { ...good, ...change }, ctx)).status;
    expect(await save({ result: good.result.replace(/-\d{10}-/, '-0000000000-') })).toBe(409); // Hides a wrong turn.
    expect(await save({ now: { ...good.now, wrong: good.now.wrong.map(() => 0) } })).toBe(409);
    expect(await save({ now: { ...good.now, plays: good.now.plays.slice(0, 5) } })).toBe(409); // Not nearly done.
    expect(await save({ now: { ...good.now, plays: [{ card: 99, pile: 'up' }] } })).toBe(409);
    expect(await save({ result: '1-100-0000000000-0' })).toBe(409);
    expect(await save({ result: good.result.replace('-100-', '-20-') })).toBe(409); // Faster than its own clock.
    expect(await save({ now: { ...good.now, extra: 1 } })).toBe(400);
    expect(await save({ no: 1 })).toBe(400);
    expect(await save({}, { postData: { n: 2 } })).toBe(401);
    expect((await post('/api/save', 'x'.repeat(5000), ANN)).status).toBe(400);
    expect(await save({})).toBe(200);
  });
  it('does not let a second try start afresh', async () => {
    const { post } = setup();
    await post('/api/save', { no: 2, now: played(2, 300, true).now }, ANN);
    expect((await post('/api/save', played(2, 30), ANN)).status).toBe(409);
  });
});

describe('streaks', () => {
  const streak = (json: unknown, no: number): number => lastTenStreak(readSave((json as { saved: string }).saved), no);
  it('count puzzles finished on their own day', async () => {
    const { get, post, state } = setup(DAY_1);
    await post('/api/save', played(1), { ...ANN, postData: { n: 1 } });
    state.now = DAY_2;
    await post('/api/save', played(2), ANN);
    expect(streak((await get('/api/today', ANN)).json, 2)).toBe(2);
  });
  it('do not grow from an old post, but its result is kept', async () => {
    const { get, post } = setup(DAY_2);
    const old = { ...ANN, postData: { n: 1 } };
    const { result } = played(1);
    expect((await post('/api/save', played(1), old)).json).toEqual({ how: 'finished' });
    await post('/api/save', played(2), ANN);
    expect(streak((await get('/api/today', ANN)).json, 2)).toBe(1);
    expect((await get('/api/results', old)).json).toMatchObject({ mine: result });
    expect(readSave(((await get('/api/today', old)).json as { saved: string }).saved).done).toEqual({ 1: result });
  });
  it('forgive a game that ends just after midnight', async () => {
    const { get, post, state } = setup(DAY_1);
    state.now = Date.parse('2026-12-22T00:20:00Z');
    await post('/api/save', played(1), { ...ANN, postData: { n: 1 } });
    expect(streak((await get('/api/today', ANN)).json, 2)).toBe(1);
  });
});

describe('counts', () => {
  it('are totals with no names, once per player, logged-out players apart', async () => {
    const { post, hashes } = setup();
    const out = { postData: { n: 2 } };
    for (const c of [ANN, ANN, { ...ANN, userId: 't2_bob' as const }, out, out]) await post('/api/count', { no: 2, event: 'start' }, c);
    await post('/api/count', { no: 2, event: 'finish' }, ANN);
    expect(Object.fromEntries(hashes.get('totals:2')!)).toEqual({ start: '2', 'out:start': '2' });
    expect(JSON.stringify([...hashes.get('totals:2')!])).not.toMatch(/t2_/);
    expect((await post('/api/count', { no: 2, event: 'hack' }, ANN)).status).toBe(400);
  });
});

describe('the daily post', () => {
  const cron = '/internal/cron/daily-post';
  it('is made once, however often and however many at once', async () => {
    const { post, posts, comments } = setup();
    await Promise.all([post(cron, {}, {}), post(cron, {}, {}), post('/internal/triggers/on-app-install', {}, {})]);
    await post(cron, {}, {});
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ title: 'UpNDown Daily No. 2: ten cards, one answer', entry: 'default', subredditName: 'LastTen', postData: { n: 2, p: LINES[1], g: 2 }, styles: { shareImageUrl: 'https://i.redd.it/m.png' } });
    expect(Buffer.byteLength(JSON.stringify(posts[0]!.postData))).toBeLessThan(2000);
    expect(comments).toEqual([expect.objectContaining({ id: 't3_post1', runAs: 'APP', sticky: true })]);
  });
  it('comes again the next day', async () => {
    const { post, posts, state } = setup(DAY_1);
    await post(cron, {}, {});
    state.now = DAY_2;
    await post(cron, {}, {});
    expect(posts.map((p) => p.postData.n)).toEqual([1, 2]);
  });
  it('goes up without a picture when the picture fails, and gets its pinned comment later', async () => {
    const { post, posts, comments, state } = setup();
    state.failMedia = true;
    state.failComments = true;
    await post(cron, {}, {});
    expect(posts[0]).not.toHaveProperty('styles');
    expect(comments).toHaveLength(0);
    state.failComments = false;
    await post(cron, {}, {});
    expect(posts).toHaveLength(1);
    expect(comments).toHaveLength(1);
  });
  it('is tried three times, then waits for a moderator', async () => {
    const { post, posts, state } = setup();
    state.failPosts = true;
    for (let i = 0; i < 3; i += 1) await expect(post(cron, {}, {})).rejects.toThrow('down');
    state.failPosts = false;
    await post(cron, {}, {});
    expect(posts).toHaveLength(0);
    expect((await post('/internal/menu/post-create', {}, {})).json).toMatchObject({ showToast: 'Today\'s puzzle is up.' });
    expect(posts).toHaveLength(1);
  });
  it('is opened by the menu, and made again if a moderator removed it', async () => {
    const { post, posts, state } = setup();
    await post(cron, {}, {});
    expect((await post('/internal/menu/post-create', {}, {})).json).toEqual({ showToast: 'Today\'s puzzle was up already.', navigateTo: 'https://www.reddit.com/r/LastTen/comments/post1' });
    state.removed.add('t3_post1');
    await post('/internal/menu/post-create', {}, {});
    expect(posts).toHaveLength(2);
  });
  it('is not made when the puzzles have run out', async () => {
    const { post, posts, logs } = setup(DAY_2 + 86_400_000);
    await post(cron, {}, {});
    expect(posts).toHaveLength(0);
    expect(logs[0]).toContain('no puzzle for day 3');
  });
  it('is found or made for a player who asks for the next puzzle', async () => {
    const { post } = setup();
    expect((await post('/api/latest', {}, { postData: { n: 1 } })).json).toEqual({ id: 't3_post1' });
    expect((await post('/api/latest', {}, { postData: { n: 1 } })).json).toEqual({ id: 't3_post1' });
  });
});

describe('commenting a result', () => {
  it('replies to the pinned comment as the player, once, and only when asked', async () => {
    const { ports, post, comments } = setup();
    await post('/internal/cron/daily-post', {}, {});
    expect((await post('/api/comment', { no: 2 }, ANN)).status).toBe(409);
    await post('/api/save', played(2, 83, true), ANN);
    expect(comments).toHaveLength(1);
    expect((await post('/api/comment', { no: 2 }, ANN)).json).toEqual({ how: 'commented' });
    expect((await post('/api/comment', { no: 2 }, ANN)).json).toEqual({ how: 'already' });
    expect(comments).toHaveLength(2);
    expect(comments[1]).toMatchObject({ id: await resultsComment(ports, 2), runAs: 'USER' });
    expect(comments[1]!.text).toBe('UpNDown Daily No. 2: **1:23**. 1 wrong turn.\n\n🟨🟩🟩🟩🟩🟩🟩🟩🟩🟩');
    expect((await post('/api/comment', { no: 2 }, { postData: { n: 2 } })).status).toBe(401);
  });
  it('can be tried again when Reddit refuses', async () => {
    const { post, comments, state } = setup();
    await post('/internal/cron/daily-post', {}, {});
    await post('/api/save', played(2), ANN);
    state.failComments = true;
    expect((await post('/api/comment', { no: 2 }, ANN)).status).toBe(502);
    state.failComments = false;
    expect((await post('/api/comment', { no: 2 }, ANN)).status).toBe(200);
    expect(comments).toHaveLength(2);
  });
});
