import type { AddressInfo } from 'node:net';
import { dailyDateOf } from '@upndown/shared-types';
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

  it('keeps the first score each account sends for the day, and shows the spread with no names', async () => {
    const ann = await account('g-ann');
    const bob = await account('g-bob');
    expect(await (await post(ann, { date: today, score: 71 })).json()).toEqual({ outcome: 'inserted' });
    expect(await (await post(ann, { date: today, score: 100 })).json()).toEqual({ outcome: 'duplicate' });
    await post(bob, { date: today, score: 100 });
    const body = await spread(today);
    expect(body).toEqual({ date: today, spread: [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1] });
    expect(JSON.stringify(body)).not.toContain('g-ann');
  });

  it('needs a signed-in player, and takes only today or yesterday', async () => {
    expect((await post(undefined, { date: today, score: 50 })).status).toBe(401);
    const ann = await account('g-ann');
    expect((await post(ann, { date: dailyDateOf(Date.now() - 3 * DAY), score: 50 })).status).toBe(400);
    expect((await post(ann, { date: today, score: 101 })).status).toBe(400);
    expect((await post(ann, { date: dailyDateOf(Date.now() - DAY), score: 50 })).status).toBe(200);
  });

  it('refuses a spread for a day that is not a date or is still to come', async () => {
    expect((await fetch(`${url}/api/daily/2026-02-30`)).status).toBe(400);
    expect((await fetch(`${url}/api/daily/${dailyDateOf(Date.now() + 5 * DAY)}`)).status).toBe(400);
  });
});
