import type { AddressInfo } from 'node:net';
import { DAILY_PLAYER_ID, newDailyState, playCard, replayDaily } from '@upndown/engine';
import { gameScore } from '@upndown/profile';
import { DAILY_BINS, dailyBinOf, dailyDateOf, deckSizeOf, type GameState } from '@upndown/shared-types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuthSettings } from '../src/auth/config.js';
import { hashToken } from '../src/auth/sessions.js';
import { createRealtimeServer } from '../src/index.js';
import { createFakeProvider } from './helpers/fake-provider.js';
import { MemoryProfileStore } from './helpers/memory-store.js';

const BASE = 'https://upndown.cloud';
const settings: AuthSettings = {
  databaseUrl: 'unused', publicBaseUrl: BASE, stateSecret: 's'.repeat(40), googleClientId: 'id', googleClientSecret: 'secret', legacyHost: undefined
};
const DAY = 86_400_000;

// A real game of the day: the first legal play each time, until there is none (or `limit` plays, as a player who left early).
function playsFor(date: string, limit = Infinity): [string, number][] {
  let state: GameState = newDailyState(date);
  while (state.gamePhase === 'playing' && state.playLog!.length < limit) {
    let next: GameState | null = null;
    for (const card of state.players[0]!.hand) {
      for (const pile of state.foundationPiles) {
        try { next = playCard(state, DAILY_PLAYER_ID, card.id, pile.id); break; } catch { /* not legal */ }
      }
      if (next) break;
    }
    if (!next) break;
    state = next;
  }
  return state.playLog!;
}
const scoreOf = (date: string, plays: [string, number][]): number => {
  const s = replayDaily(date, plays)!;
  return gameScore({ outcome: s.gamePhase === 'won' ? 'won' : 'lost', cardsTotal: deckSizeOf(s.settings), cardsLeft: s.drawPile.length + s.players[0]!.hand.length })!;
};

describe('the Daily Deal routes', () => {
  let server: ReturnType<typeof createRealtimeServer>;
  let store: MemoryProfileStore;
  let url = '';
  const today = dailyDateOf(Date.now());

  beforeEach(async () => {
    process.env.ALLOWED_ORIGINS = 'https://upndown.cloud,http://localhost:5173';
    store = new MemoryProfileStore();
    server = createRealtimeServer(0, { settings, store, provider: createFakeProvider() });
    await server.auth.start();
    await new Promise<void>((resolve) => server.httpServer.listen(0, () => resolve()));
    url = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    delete process.env.ALLOWED_ORIGINS;
    await server.auth.stop();
    await new Promise<void>((resolve) => server.httpServer.close(() => resolve()));
  });

  const account = async (googleId: string): Promise<string> => {
    const { userId } = await store.findOrCreateUser('google', googleId);
    await store.createSession(userId, hashToken(`token-${googleId}`), new Date(Date.now() + 1e9));
    return `__Host-upndown_session=token-${googleId}`;
  };
  const post = (cookie: string | undefined, body: unknown) =>
    fetch(`${url}/api/me/daily`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const spread = async (date: string) => (await fetch(`${url}/api/daily/${date}`)).json() as Promise<{ spread: number[] }>;

  it('keeps the first result each account sends for the day, scored on the server, and shows the spread with no names', async () => {
    const ann = await account('g-ann');
    const bob = await account('g-bob');
    const full = playsFor(today);
    const early = playsFor(today, 3);
    expect(await (await post(ann, { date: today, plays: full })).json()).toEqual({ outcome: 'inserted' });
    expect(await (await post(ann, { date: today, plays: early })).json()).toEqual({ outcome: 'duplicate' });
    await post(bob, { date: today, plays: early });
    const expected = Array.from({ length: DAILY_BINS }, () => 0);
    expected[dailyBinOf(scoreOf(today, full))]! += 1;
    expected[dailyBinOf(scoreOf(today, early))]! += 1;
    const body = await spread(today);
    expect(body).toEqual({ date: today, spread: expected });
    expect(JSON.stringify(body)).not.toContain('g-ann');
  });

  // The score is never taken from the browser: a made-up score, or plays that are not legal on the day's deck, are refused.
  it('refuses a score sent without plays, and plays that cannot happen', async () => {
    const ann = await account('g-ann');
    expect((await post(ann, { date: today, score: 100 })).status).toBe(400);
    expect((await post(ann, { date: today, plays: [], score: 100 })).status).toBe(400);
    const plays = playsFor(today);
    expect((await post(ann, { date: today, plays: [...plays, plays[0]!] })).status).toBe(400);
    expect((await post(ann, { date: today, plays: [['c-99', 0]] })).status).toBe(400);
    expect((await spread(today)).spread.reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('needs a signed-in player, and takes only today or yesterday', async () => {
    expect((await post(undefined, { date: today, plays: playsFor(today) })).status).toBe(401);
    const ann = await account('g-ann');
    const old = dailyDateOf(Date.now() - 3 * DAY);
    expect((await post(ann, { date: old, plays: playsFor(old) })).status).toBe(400);
    const yesterday = dailyDateOf(Date.now() - DAY);
    expect((await post(ann, { date: yesterday, plays: playsFor(yesterday) })).status).toBe(200);
  });

  it('refuses a spread for a day that is not a date or is still to come', async () => {
    expect((await fetch(`${url}/api/daily/2026-02-30`)).status).toBe(400);
    expect((await fetch(`${url}/api/daily/${dailyDateOf(Date.now() + 5 * DAY)}`)).status).toBe(400);
  });
});
