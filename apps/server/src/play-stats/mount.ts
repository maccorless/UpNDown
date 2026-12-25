import type { Express, NextFunction, Request, Response } from 'express';
import type { Pool } from 'pg';
import { lastTenDayOf, levelOf, playCountSchema, type CountedEvent, type GameState } from '@upndown/shared-types';
import { createIpRateLimiter } from '../auth/http-rate-limit.js';
import { shiftDay } from '../last-ten/counts.js';
import type { Log } from '../last-ten/log.js';
import { periodOf, privatePage, sendOwnerPage } from '../owner-page.js';
import { accountTotals, addCount, countingSince, deals, readCounts, savedGames, savedPlayers, summariseCounts, summariseGames, type Counted } from './data.js';
import { playStatsPage } from './page.js';

const MINUTE = 60_000;
const DAY_MS = 86_400_000;

export interface PlayStatsOptions {
  log: Log;
  trustedProxyHops: number;
  pool: () => Pool | undefined;
  /** Whether this session cookie belongs to an account. Which one is never asked. */
  signedIn: (cookie: string | undefined) => Promise<boolean>;
  /** Null: this server has no owner. */
  ownerOf: (cookie: string | undefined) => Promise<boolean | null>;
}

// Statistics of the full game: anonymous totals as games are played, and the owner's page at /stats. With no database nothing is counted.
export function mountPlayStats(app: Express, { log, trustedProxyHops, pool, signedIn, ownerOf }: PlayStatsOptions) {
  const limiter = createIpRateLimiter(trustedProxyHops);
  const writing = new Set<Promise<void>>();

  // Never awaited by a game, and never fails one.
  const add = (counted: Counted): void => {
    const db = pool();
    if (!db) return;
    const job: Promise<void> = addCount(db, lastTenDayOf(Date.now()), counted).catch((err: unknown) => {
      const code = (err as { code?: unknown }).code;
      log('warn', 'play_stats.count_not_saved', { code: typeof code === 'string' ? code : 'unknown' });
    }).finally(() => { writing.delete(job); });
    writing.add(job);
  };

  const played = (event: CountedEvent, state: GameState, anyoneSignedIn: boolean): void => {
    add({ kind: 'table', event, level: levelOf(state.settings, false) ?? 'custom', players: state.players.length, robots: state.players.filter((p) => p.robot).length, signedIn: anyoneSignedIn });
  };

  app.post('/api/play-count', (req: Request, res: Response, next: NextFunction) => {
    res.set('Cache-Control', 'no-store');
    if (!limiter.allow(req, 'play-count', 60, MINUTE)) { res.status(429).json({}); return; }
    const said = playCountSchema.safeParse(req.body);
    if (!said.success) { res.status(400).json({}); return; }
    if (!pool()) { res.status(204).end(); return; }
    signedIn(req.headers.cookie).then((member) => {
      add({ ...said.data, players: 1, robots: 0, signedIn: member });
      res.status(204).end();
    }).catch(next);
  });

  const show = async (req: Request, res: Response): Promise<void> => {
    const owner = await ownerOf(req.headers.cookie);
    // Only others are limited, so nobody can lock the owner out.
    if (owner !== true && !limiter.allow(req, 'play-stats', 60, MINUTE)) { res.set({ 'Retry-After': '60', 'Cache-Control': 'no-store' }).status(429).json({}); return; }
    const db = pool();
    if (owner !== true || !db) { sendOwnerPage(res, 403, privatePage(owner !== null, false)); return; }
    const now = Date.now();
    const days = periodOf(req.query.days);
    const from = shiftDay(lastTenDayOf(now), 1 - days);
    const since = new Date(now - days * DAY_MS);
    // One after another: the pool is small, and people are playing.
    const counts = summariseCounts(await readCounts(db, from));
    const games = summariseGames(await savedGames(db, since));
    sendOwnerPage(res, 200, playStatsPage({
      days, counts, games, since: await countingSince(db), players: await savedPlayers(db, since), accounts: await accountTotals(db, since), deals: await deals(db, from)
    }));
  };
  app.get('/stats', (req, res, next) => { show(req, res).catch(next); });

  return { played, stop: async (): Promise<void> => { limiter.stop(); await Promise.race([Promise.allSettled([...writing]), new Promise((resolve) => { setTimeout(resolve, 5_000).unref(); })]); } };
}
