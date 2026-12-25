import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import pg from 'pg';
import { defaultMultiplayerSettings, normalSolitaireSettings, type CountedEvent, type GameState } from '@upndown/shared-types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/db/migrate.js';
import { GameManager } from '../src/game-manager.js';
import { summariseCounts, summariseGames, type CountRow, type SavedGame } from '../src/play-stats/data.js';
import { mountPlayStats } from '../src/play-stats/mount.js';
import { PgProfileStore, type GameResultRow } from '../src/profile/store.js';
import { lastTenRig } from './helpers/last-ten.js';
import { lobbyWithUsers, rig, setUpWin } from './helpers/rig.js';

const c = (over: Partial<CountRow>): CountRow => ({ day: '2026-12-25', kind: 'solitaire', event: 'start', level: 'normal', players: 1, robots: 0, signedIn: false, n: 1, ...over });
const g = (over: Partial<SavedGame>): SavedGame => ({
  kind: 'solitaire', outcome: 'won', players: 1, robots: 0, durationMs: 600_000, cardsLeft: 0, handSize: 8, minCards: 2, maxCard: 99, minCard: 2, refill: true, wild: null,
  hints: false, lookups: false, skips: false, trades: false, undos: false, ...over
});

describe('what the totals say', () => {
  it('adds up days, levels and tables, newest day first', () => {
    const s = summariseCounts([
      c({ day: '2026-12-24', n: 4 }), c({ day: '2026-12-24', event: 'won', n: 1 }), c({ day: '2026-12-24', event: 'lost', n: 2 }),
      c({ n: 2, signedIn: true }), c({ kind: 'guided', level: 'custom' }), c({ kind: 'daily' }),
      c({ kind: 'table', players: 3, robots: 2, signedIn: true, n: 2 }), c({ kind: 'table', players: 3, robots: 2, event: 'won' }), c({ kind: 'table', players: 2, level: 'easy' })
    ]);
    expect(s.total).toEqual({ started: 11, won: 2, lost: 2, winRate: 0.5 });
    expect(s.signedInShare).toBeCloseTo(4 / 11);
    expect(s.days).toEqual([
      { day: '2026-12-25', solitaire: 3, daily: 1, tables: 3, ended: 1, winRate: 1, guests: 3 },
      { day: '2026-12-24', solitaire: 4, daily: 0, tables: 0, ended: 3, winRate: 1 / 3, guests: 4 }
    ]);
    expect(s.levels.map((l) => `${l.kind} ${l.level} ${l.started}`)).toEqual(['solitaire normal 6', 'table easy 1', 'table normal 2', 'daily normal 1', 'guided custom 1']);
    expect(s.tables.map((l) => [l.players, l.robots, l.started, l.won])).toEqual([[2, 0, 1, 0], [3, 2, 2, 1]]);
  });

  it('says nothing, not zero, where there is nothing', () => {
    expect(summariseCounts([])).toMatchObject({ total: { started: 0, winRate: null }, signedInShare: null, days: [], levels: [], tables: [] });
    expect(summariseGames([])).toMatchObject({ all: { games: 0, winRate: null, minutes: null, cardsLeft: null }, levels: [], tables: [] });
  });

  it('takes the middle length and cards left, and leaves games left early out of the win rate', () => {
    const s = summariseGames([
      g({}), g({ outcome: 'lost', cardsLeft: 10, durationMs: 1_200_000, hints: true }), g({ outcome: 'lost', cardsLeft: 30, durationMs: 90_000_000, hints: true }),
      g({ handSize: 7 }), g({ kind: 'daily', hints: true }),
      g({ kind: 'table', outcome: 'abandoned', cardsLeft: 60, handSize: 7, players: 4, robots: null, refill: null, wild: 2 })
    ]);
    expect(s.levels.map((l) => [l.kind, l.level, l.games, l.left])).toEqual([['solitaire', 'normal', 3, 0], ['solitaire', 'hard', 1, 0], ['table', 'normal', 1, 1], ['daily', 'normal', 1, 0]]);
    expect(s.levels[0]).toMatchObject({ winRate: 1 / 3, minutes: 20, cardsLeft: 20 });
    expect(s.levels[2]).toMatchObject({ winRate: null, minutes: null, cardsLeft: null });
    expect(s.tables).toMatchObject([{ players: 4, robots: null, games: 1 }]);
    expect(s.features.find((f) => f.name === 'Hint')).toEqual({ name: 'Hint', games: 2, share: 2 / 5, winRate: 0 });
    expect(s.features.find((f) => f.name === 'Wild cards in the deck')).toMatchObject({ games: 1, winRate: null });
  });
});

describe('games at tables', () => {
  it('are told of when they start and end, with whether anyone is signed in', () => {
    const told: string[] = [];
    const l = lobbyWithUsers([{ id: 'p1', userId: 'u1' }, { id: 'p2' }]);
    (l.manager as unknown as { hooks: { onPlayed: (e: CountedEvent, s: GameState, m: boolean) => void } }).hooks.onPlayed = (event, state, member) => { told.push(`${event} ${state.players.length} ${member}`); };
    l.manager.startGame('p1', l.gameId);
    rig(l.room, (s) => setUpWin(s, 'p1'));
    l.manager.playCard('p1', { gameId: l.gameId, cardId: 'c-2', pileId: 0 });
    expect(told).toEqual(['start 2 true', 'won 2 true']);
  });
  it('go on when counting fails', () => {
    const manager = new GameManager({ onPlayed: () => { throw new Error('no'); } });
    const { gameId } = manager.createGame('p1', { playerName: 'A', settings: defaultMultiplayerSettings } as never);
    manager.joinGame('p2', { gameId, playerName: 'B' } as never);
    expect(manager.startGame('p1', gameId).gamePhase).not.toBe('lobby');
  });
});

describe('a server with no database', () => {
  it('takes a count and keeps nothing, refuses anything else, and has no page for anyone', async () => {
    const server = await lastTenRig();
    try {
      const good = { kind: 'solitaire', event: 'start', level: 'normal' };
      expect((await server.send('POST', '/api/play-count', good)).status).toBe(204);
      expect((await server.send('POST', '/api/play-count', { ...good, player: 'Ada' })).status).toBe(400);
      expect((await server.send('POST', '/api/play-count', good, { origin: 'https://someone.example' })).status).toBe(500);
      const page = await server.get('/stats');
      expect([page.status, page.headers['cache-control']]).toEqual([403, 'private, no-store']);
      expect(page.text).toContain('This page is private');
      let last = 0;
      for (let i = 0; i < 60; i += 1) last = (await server.send('POST', '/api/play-count', good)).status;
      expect(last).toBe(429);
    } finally { await server.stop(); }
  });
});

// Needs a real Postgres (CI service container). Set TEST_DATABASE_URL to run locally.
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('statistics of the full game, against Postgres', () => {
  const schema = `t_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  let admin: pg.Pool; let pool: pg.Pool; let base: string; let close: () => Promise<void>; let owned = true;
  let stats: ReturnType<typeof mountPlayStats>;
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query(`create schema ${schema}`);
    pool = new pg.Pool({ connectionString: url, max: 3, options: `-c search_path=${schema}` });
    await migrate(pool);
    const app = express();
    app.use(express.json());
    stats = mountPlayStats(app, { log: () => undefined, trustedProxyHops: 1, pool: () => pool, signedIn: async (cookie) => cookie !== undefined, ownerOf: async (cookie) => (owned ? cookie === 'the-owner' : null) });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => { server.once('listening', resolve); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = async () => { await stats.stop(); await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }); };
  });
  afterAll(async () => {
    await close();
    await pool.end();
    await admin.query(`drop schema ${schema} cascade`);
    await admin.end();
  });
  beforeEach(async () => { await pool.query('truncate play_counts, users cascade'); });

  const account = async (name: string, confirmed = true): Promise<string> =>
    (await pool.query('insert into users (settings, name_confirmed) values ($1, $2) returning id', [JSON.stringify({ playerName: name }), confirmed])).rows[0].id as string;
  const result = (userId: string, over: Partial<GameResultRow> = {}): GameResultRow => ({
    userId, gameId: randomUUID(), mode: 'solitaire', outcome: 'won', startedAt: new Date(Date.now() - 900_000), endedAt: new Date(Date.now() - 300_000), durationMs: 600_000, turns: 10, playerCount: 1,
    cardsTotal: 98, cardsLeft: 0, myCardsPlayed: 98, myTotalMovement: 0, mySpecialPlays: 0, myNasCheats: 0, mySkips: 0, myTrades: 0, myLookups: 0, myHints: 0, robotCount: 0, myUndos: null, myReactions: null,
    playedLastCard: null, myLifelines: null, myMarkFollows: null, handSize: 8, minCardsPerTurn: 2, maxCard: 99, settings: { ...normalSolitaireSettings }, ...over
  });
  const page = async (cookie?: string, query = '') => {
    const reply = await fetch(`${base}/stats${query}`, { headers: { 'x-forwarded-for': '203.0.113.9', ...(cookie ? { cookie } : {}) } });
    return { status: reply.status, headers: reply.headers, text: await reply.text() };
  };

  it('keeps totals of games and nothing about who', async () => {
    const say = (cookie?: string) => fetch(`${base}/api/play-count`, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ kind: 'solitaire', event: 'start', level: 'hard' }) });
    await Promise.all([say(), say(), say('someone')]);
    stats.played('won', { settings: defaultMultiplayerSettings, players: [{}, { robot: true }] } as unknown as GameState, false);
    await expect.poll(async () => (await pool.query('select kind, event, level, players, robots, signed_in, n::int from play_counts order by kind, signed_in')).rows).toEqual([
      { kind: 'solitaire', event: 'start', level: 'hard', players: 1, robots: 0, signed_in: false, n: 2 },
      { kind: 'solitaire', event: 'start', level: 'hard', players: 1, robots: 0, signed_in: true, n: 1 },
      { kind: 'table', event: 'won', level: 'normal', players: 2, robots: 1, signed_in: false, n: 1 }
    ]);
  });

  it('shows the owner who plays and how, and nothing of it to anyone else', async () => {
    const store = new PgProfileStore(pool);
    const [ada, bob, eve] = [await account('<b>Ada</b> & Co'), await account('Bob Stone'), await account('Handed Out', false)];
    const table = randomUUID();
    const seat = { mode: 'multiplayer' as const, gameId: table, playerCount: 4, robotCount: 1, handSize: 7, settings: { ...defaultMultiplayerSettings } };
    const written = await store.recordResults([
      result(ada), result(ada, { outcome: 'lost', cardsLeft: 12, myHints: 2 }), result(ada, { gameId: 'daily-2026-12-25' }), result(bob, { gameId: 'daily-2026-12-25', outcome: 'lost', cardsLeft: 5 }),
      result(ada, seat), result(bob, { ...seat, outcome: 'abandoned', cardsLeft: 40 }), result(eve), result(bob, { endedAt: new Date(Date.now() - 20 * 86_400_000) })
    ]);
    expect(written.every((w) => w.outcome === 'inserted')).toBe(true);
    await store.recordDaily(ada, new Date().toISOString().slice(0, 10), 100);
    for (const cookie of [undefined, ada, 'the-owner-not']) {
      const no = await page(cookie);
      expect([no.status, no.headers.get('cache-control')]).toEqual([403, 'private, no-store']);
      expect(no.text).not.toMatch(/<table|Ada|Stone/);
    }
    owned = false;
    expect((await page('the-owner')).status).toBe(403);
    owned = true;
    const mine = await page('the-owner', '?days=7');
    expect(mine.status).toBe(200);
    expect(mine.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(mine.text).toContain('<a href="?days=7" aria-current="page">');
    // Two of solitaire, a Daily Deal and a table; three of four won.
    expect(mine.text).toMatch(/Ada[^<]*<\/th><td>2<\/td><td>1<\/td><td>1<\/td><td>75%<\/td><td>40 min<\/td><td>1<\/td>/);
    expect(mine.text).toMatch(/Bob Stone<\/th><td>0<\/td><td>1<\/td><td>1<\/td><td>0%<\/td>/);
    // The table is one game, and was won, although Bob was removed from it. Two people's Daily Deals are two games.
    expect(mine.text).toContain('<th scope="row">3 people, 1 robot</th><td>1</td><td>0</td><td>100%</td><td>10 min</td><td>–</td>');
    expect(mine.text).toContain('<th scope="row">Daily Deal</th><td class="l">Normal</td><td>2</td><td>0</td><td>50%</td>');
    expect(mine.text).toContain('<th scope="row">Hint</th><td>1</td><td>25%</td><td>0%</td>');
    // A name nobody chose is not shown, and a name is text whatever is in it.
    expect(mine.text).toContain('No name yet');
    expect(mine.text).not.toMatch(/Handed|<b>Ada|<script/);
    expect((await page('the-owner')).text).toMatch(/Bob Stone<\/th><td>1<\/td>/);
  });
});
