import { readFile } from 'node:fs/promises';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { Pool } from 'pg';
import { countLastTenBackTens, fitLastTenPlays, lastTenSolved, newLastTen, playLastTen, type LastTenGame } from '@upndown/engine';
import { lastTenCardSvg, lastTenDayOf, lastTenToday, lastTenAccountSchema, lastTenCountSchema, lastTenFinishSchema, lastTenStartSchema, packLastTen, packLastTenResult, unpackLastTenResult, type LastTenDay } from '@upndown/shared-types';
import { createIpRateLimiter } from '../auth/http-rate-limit.js';
import { loadLastTenBank, nextMidnight, playable } from './bank.js';
import { LastTenCounts, shiftDay, summarise } from './counts.js';
import { EMBED_SCRIPT } from './embed-script.js';
import { feedBody, parsePartners, partnerOf } from './feed.js';
import type { Log } from './log.js';
import { playerNetwork } from './address.js';
import { LastTenPlays, playSecret } from './plays.js';
import { PicturesBusy, PictureStore, siteCardSvg } from './pictures.js';
import { fillPreview, lastTenPreview, printedAddress, resultPreview, siteBase, sitePreview, type Preview } from './previews.js';
import { privatePage, STATS_PERIODS, statsPage } from './stats-page.js';
import { bearerOf, sameSecret } from './secrets.js';

const MINUTE = 60_000;
const MIN_STATS_KEY = 20;

export interface LastTenOptions {
  env: NodeJS.ProcessEnv;
  log: Log;
  trustedProxyHops: number;
  allowedOrigins: readonly string[];
  clientDistDir: string | undefined;
  /** The app's own CORS rule, for /api/last-ten. The feed, the pictures and the embed script are open to every site. */
  cors: RequestHandler;
  /** Sends page loads on the old address to the current one. */
  legacyRedirect: RequestHandler;
  pool: () => Pool | undefined;
  /** The account whose session cookie this is, if any. */
  userOf: (cookie: string | undefined) => Promise<string | null>;
  /** Whether it is the site owner's session. Null: this server has no owner. */
  ownerOf: (cookie: string | undefined) => Promise<boolean | null>;
}

// UpNDown Daily's routes: the API, the pages with their link previews, the pictures, the embed and the partner feed. Mount before the
// app-wide cors(), which refuses other sites. `sendIndex` answers with the main site's page, its link preview filled in.
export function mountLastTen(app: Express, options: LastTenOptions): { sendIndex: RequestHandler; stop: () => Promise<void> } {
  const { env, log, clientDistDir, pool } = options;
  const bank = loadLastTenBank(env, log);
  const base = siteBase(env.PUBLIC_BASE_URL, options.allowedOrigins);
  const address = printedAddress(base);
  const partners = parsePartners(env.LAST_TEN_FEED_KEYS, log);
  const statsKey = env.LAST_TEN_STATS_KEY?.trim() || undefined;
  if (statsKey && statsKey.length < MIN_STATS_KEY) log('warn', 'last_ten.stats_key_ignored', { reason: `needs at least ${MIN_STATS_KEY} characters` });
  const statsOn = statsKey !== undefined && statsKey.length >= MIN_STATS_KEY;
  const counting = env.LAST_TEN_COUNTING === 'on';
  const counts = counting || statsOn ? new LastTenCounts(pool, log) : null;
  const plays = new LastTenPlays(pool, playSecret(env), log);
  const pictures = new PictureStore();
  const limiter = createIpRateLimiter(options.trustedProxyHops);
  // By the player's own connection where it is known, so one busy visitor does not use up everyone's limit.
  const allow = (req: Request, name: string, perMinute: number): boolean =>
    limiter.allow(req, name, perMinute, MINUTE, playerNetwork(req, options.trustedProxyHops));

  const run = (handler: (req: Request, res: Response) => Promise<void>): RequestHandler => (req, res, next) => { handler(req, res).catch(next); };
  const tooMany = (res: Response): void => { res.set({ 'Retry-After': '60', 'Cache-Control': 'no-store' }).status(429).json({ error: 'Too many requests. Try again in a minute.' }); };
  const untilMidnight = (scope: 'public' | 'private', atMost: number, now: number): string =>
    `${scope}, max-age=${Math.min(atMost, Math.floor((nextMidnight(now) - now) / 1000))}`;
  // One answer for every puzzle that cannot be had, so nothing tells a coming one from one that will never be.
  const notFound = (res: Response): void => { res.set('Cache-Control', 'no-store').status(404).json({}); };
  const shown = (day: LastTenDay) => ({ no: day.no, date: day.date, grade: day.grade, puzzle: packLastTen(day) });
  const todays = (now: number): LastTenDay | null => playable(bank, lastTenToday(now), now);

  // ---- API ----
  // Reading a puzzle has no rate limit: it costs less than checking one, and a server-wide limit would shut players out on a busy day.
  const api = express.Router();
  api.use(options.cors);
  api.get('/today', (_req, res) => {
    const now = Date.now();
    const today = todays(now);
    if (!today) {
      res.set('Cache-Control', 'no-store').status(503).json({ error: 'UpNDown Daily is not available on this server right now.' });
      return;
    }
    res.set('Cache-Control', untilMidnight('public', 300, now)).json({ today: shown(today), counting, now, nextAt: nextMidnight(now) });
  });
  if (statsOn) {
    api.get('/counts', run(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      // Only wrong keys are limited, so nobody can lock the owner out.
      if (!sameSecret(bearerOf(req) ?? '', statsKey)) {
        if (!allow(req, 'last-ten.counts', 30)) { tooMany(res); return; }
        res.set('WWW-Authenticate', 'Bearer').status(401).json({ error: 'Wrong or missing key.' });
        return;
      }
      const asked = Number(req.query.days ?? 90);
      const days = Number.isInteger(asked) ? Math.max(1, Math.min(400, asked)) : 90;
      const now = Date.now();
      const today = lastTenDayOf(now);
      const from = shiftDay(today, 1 - days);
      const read = await counts!.read(from).catch(() => null);
      if (!read) { res.status(503).json({ error: 'The database is not answering. Nothing is lost; try again later.' }); return; }
      res.json({ counting, storage: counts!.storage(), refused: counts!.refused, from, to: today, ...summarise(read.counts, read.times, today) });
    }));
  }
  // ---- Plays, by player. With no database there are none, and the page shows no board. ----
  const PLAYER = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const kept = (name: string, perMinute: number, handler: (req: Request, res: Response, userId: string | null) => Promise<void>): RequestHandler => run(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!plays.ready()) { res.status(204).end(); return; }
    if (!allow(req, name, perMinute)) { tooMany(res); return; }
    try {
      await handler(req, res, await options.userOf(req.headers.cookie));
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      log('warn', 'last_ten.play_failed', { route: name, code: typeof code === 'string' ? code : 'unknown' });
      if (!res.headersSent) res.status(503).json({ error: 'The database is not answering.' });
    }
  });
  const refuse = (res: Response): void => { res.status(400).json({ error: 'Not a play.' }); };
  // The asker's own connection as the board sees it, so a deployment can be checked. Null: one play per connection is not applied.
  api.get('/address', (req, res) => { res.set('Cache-Control', 'no-store').json({ address: playerNetwork(req, options.trustedProxyHops) }); });
  api.post('/start', express.json({ limit: '1kb' }), kept('last-ten.start', 200, async (req, res, userId) => {
    const now = Date.now();
    const start = lastTenStartSchema.safeParse(req.body);
    if (!start.success || !playable(bank, start.data.no, now)) { refuse(res); return; }
    await plays.start(start.data, playerNetwork(req, options.trustedProxyHops), userId, now);
    res.status(204).end();
  }));
  api.post('/finish', express.json({ limit: '1kb' }), kept('last-ten.finish', 200, async (req, res, userId) => {
    const now = Date.now();
    const play = lastTenFinishSchema.safeParse(req.body);
    const day = play.success ? playable(bank, play.data.no, now) : null;
    if (!play.success || !day) { refuse(res); return; }
    // Played through again here: only the answer is taken for a finish.
    const end = play.data.plays.reduce<LastTenGame | null>((game, p) => game && playLastTen(game, Number(p.slice(0, -1)), p.endsWith('u') ? 'up' : 'down'), newLastTen(day));
    if (!end || !lastTenSolved(end) || !(await plays.finish(play.data, userId, now))) { refuse(res); return; }
    res.json(await plays.board(day.no, play.data.player, userId));
  }));
  api.get('/board/:no', kept('last-ten.board', 600, async (req, res, userId) => {
    const no = String(req.params.no);
    const day = /^[1-9]\d{0,4}$/.test(no) ? playable(bank, Number(no), Date.now()) : null;
    if (!day) { notFound(res); return; }
    const player = String(req.headers['x-last-ten-player'] ?? '');
    res.json(await plays.board(day.no, PLAYER.test(player) ? player : null, userId));
  }));
  api.post('/account', express.json({ limit: '48kb' }), kept('last-ten.account', 60, async (req, res, userId) => {
    if (!userId) { res.status(401).json({}); return; }
    const body = lastTenAccountSchema.safeParse(req.body);
    if (!body.success) { refuse(res); return; }
    res.json({ results: await plays.join(userId, body.data.player, body.data.results, playerNetwork(req, options.trustedProxyHops), Date.now()) });
  }));
  if (statsOn) {
    // How hard each puzzle proved, whoever happened to play it. packages/engine/tools/last-ten-learn.ts reads this.
    api.get('/grading', run(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (!sameSecret(bearerOf(req) ?? '', statsKey)) {
        if (!allow(req, 'last-ten.counts', 30)) { tooMany(res); return; }
        res.set('WWW-Authenticate', 'Bearer').status(401).json({ error: 'Wrong or missing key.' });
        return;
      }
      if (!plays.ready()) { res.status(503).json({ error: 'No database.' }); return; }
      const { plays: rows, puzzles } = await plays.grading();
      const { players, measured } = fitLastTenPlays(rows);
      res.json({
        players, plays: rows.length,
        // Each has had its day, so the puzzle itself may be told.
        puzzles: puzzles.flatMap((p) => {
          const day = playable(bank, p.no, Date.now());
          return day ? [{ ...p, grade: day.grade, puzzle: packLastTen(day), ...(measured.get(p.no) ?? { measured: null, medianSeconds: null }) }] : [];
        })
      });
    }));
  }
  api.post('/count', (_req, res, next) => { if (counting) next(); else res.status(204).end(); },
    (req, res, next) => {
      if (allow(req, 'last-ten.count', 1000)) { next(); return; }
      counts!.refused += 1;
      tooMany(res);
    }, express.json({ limit: '1kb' }), (req, res) => {
      const now = Date.now();
      const count = lastTenCountSchema.safeParse(req.body);
      // Only what our own page can say: here, not on Reddit, and about today's puzzle or one still being played from yesterday.
      const behind = count.success ? lastTenToday(now) - count.data.no : -1;
      if (!count.success || count.data.place === 'reddit' || behind < 0 || behind > 1) { res.status(400).json({ error: 'Not a count.' }); return; }
      counts!.record(count.data, now);
      res.status(204).end();
    });
  api.get('/:no', (req, res) => {
    const now = Date.now();
    const no = String(req.params.no);
    const day = /^[1-9]\d{0,4}$/.test(no) ? playable(bank, Number(no), now) : null;
    if (!day) { notFound(res); return; }
    res.set('Cache-Control', untilMidnight('public', 86_400, now)).json({ puzzle: shown(day) });
  });
  api.use((_req, res) => { notFound(res); });
  // A body that is not JSON, or too big. Anything else goes to the app.
  api.use((err: { status?: unknown }, _req: Request, res: Response, next: NextFunction) => {
    if (typeof err.status === 'number' && err.status >= 400 && err.status < 500 && !res.headersSent) res.status(err.status).json({ error: 'Not a count.' });
    else next(err);
  });
  app.use('/api/last-ten', api);

  // ---- The feed, for any site ----
  app.options(['/feed/daily.json', '/feed/last-ten.json'], (_req, res) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Allow-Headers': 'Authorization, If-None-Match', 'Access-Control-Max-Age': '86400' }).status(204).end();
  });
  app.get(['/feed/daily.json', '/feed/last-ten.json'], (_req, res, next) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'ETag' });
    res.vary('Authorization');
    next();
  }, (req, res) => {
    const now = Date.now();
    const asked = req.headers.authorization !== undefined || req.query.key !== undefined;
    const key = bearerOf(req) ?? (typeof req.query.key === 'string' ? req.query.key : '');
    const partner = asked ? partnerOf(partners, key) : null;
    // A partner's limit is its own, so nobody else can use it up.
    if (!(partner ? limiter.allowUser(partner.name, 'last-ten.feed', 60, MINUTE) : allow(req, 'last-ten.feed', 60))) { tooMany(res); return; }
    if (asked && !partner) {
      res.set({ 'WWW-Authenticate': 'Bearer', 'Cache-Control': 'no-store' }).status(401).json({ error: 'Unknown key. Leave it out for the free sample.' });
      return;
    }
    if (!bank) { res.set('Cache-Control', 'no-store').status(503).json({ error: 'The feed is not available right now.' }); return; }
    if (partner) log('info', 'last_ten.feed', { partner: partner.name });
    res.set('Cache-Control', partner ? untilMidnight('private', 300, now) : untilMidnight('public', 3600, now)).json(feedBody(bank, partner !== null, now, base));
  });

  // ---- Pictures ----
  app.get(['/daily/card/:file', '/last-ten/card/:file'], run(async (req, res) => {
    const now = Date.now();
    const name = /^(.+)\.png$/.exec(String(req.params.file))?.[1] ?? '';
    const dayNo = /^day-([1-9]\d{0,4})$/.exec(name)?.[1];
    const result = unpackLastTenResult(name);
    const day = playable(bank, result ? result.no : Number(dayNo ?? 0), now);
    let id: string;
    let svg: () => string;
    if (name === 'site') [id, svg] = ['site', siteCardSvg];
    else if (day) [id, svg] = [result ? packLastTenResult(result) : `day-${day.no}`, () => lastTenCardSvg(day.no, result, result ? countLastTenBackTens(day) : 0, address)];
    else { notFound(res); return; }
    try {
      // The queue is what protects the server; this only keeps one address from filling it. Link-preview services ask for many.
      const png = pictures.has(id) || !result || allow(req, 'last-ten.card', 600)
        ? await pictures.get(id, svg, !result).catch((err: unknown) => { if (result && err instanceof PicturesBusy) return null; throw err; })
        : null;
      if (!png) {
        // Too busy for this result: the day's own picture, never to be kept as this one.
        const plain = await pictures.get(`day-${day!.no}`, () => lastTenCardSvg(day!.no, null, 0, address), true);
        res.set({ 'Cache-Control': 'no-store', 'X-Last-Ten-Picture': 'plain', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' }).type('png').send(plain);
        return;
      }
      // A picture of a day never changes. The site's own may, with a release.
      res.set({ 'Cache-Control': id === 'site' ? 'public, max-age=86400' : 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' })
        .type('png').send(png);
    } catch (err) {
      log('error', 'last_ten.picture_failed', { error: err instanceof Error ? err.message : 'unknown' });
      res.set({ 'Retry-After': '5', 'Cache-Control': 'no-store' }).status(503).end();
    }
  }));

  // ---- Pages ----
  const sendPage = async (res: Response, file: string, preview: Preview): Promise<void> => {
    let html: string | null = null;
    if (clientDistDir) html = await readFile(path.join(clientDistDir, file), 'utf8').catch(() => null);
    if (html === null) { res.set('Cache-Control', 'no-store').status(404).type('text').send('This page is not available on this server.'); return; }
    // Always asked for again (cheaply, by ETag): the preview changes every day and the page's scripts with every release.
    res.set('Cache-Control', 'no-cache').type('html').send(fillPreview(html, preview));
  };
  app.get(['/daily/embed.js', '/last-ten/embed.js'], (_req, res) => {
    res.set({ 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' }).type('js').send(EMBED_SCRIPT);
  });
  app.get(['/daily/embed', '/last-ten/embed'], run(async (_req, res) => {
    // The one page other sites may frame.
    res.removeHeader('X-Frame-Options');
    res.set('Content-Security-Policy', 'frame-ancestors *');
    await sendPage(res, 'last-ten.html', lastTenPreview(base, todays(Date.now()), true));
  }));
  app.get(['/daily', '/daily/r/:code'], options.legacyRedirect, run(async (req, res) => {
    const now = Date.now();
    const result = unpackLastTenResult(String(req.params.code));
    const known = result && playable(bank, result.no, now);
    await sendPage(res, 'last-ten.html', known ? resultPreview(base, result) : lastTenPreview(base, todays(now)));
  }));
  // ---- The owner's statistics ----
  // Written out here, whole, and only for the owner: nobody else is sent any of it, or a page that could ask for it.
  const ownerPage = (res: Response, status: number, html: string): void => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
    res.status(status).type('html').send(html);
  };
  app.get('/daily/stats/in', (_req, res) => { ownerPage(res, 200, '<!doctype html><html lang="en"><title>One moment</title><meta http-equiv="refresh" content="0;url=/daily/stats"><a href="/daily/stats">Go on</a></html>'); });
  app.get('/daily/stats', options.legacyRedirect, run(async (req, res) => {
    const owner = await options.ownerOf(req.headers.cookie);
    // Only others are limited, so nobody can lock the owner out.
    if (owner !== true && !allow(req, 'last-ten.owner', 60)) { tooMany(res); return; }
    if (owner !== true) { ownerPage(res, 403, privatePage(owner !== null, req.query.refused !== undefined)); return; }
    const now = Date.now();
    const days = STATS_PERIODS.find((n) => String(n) === req.query.days) ?? 30;
    const today = lastTenDayOf(now);
    const no = lastTenToday(now);
    const [read, proved, players, board] = await Promise.all([
      counts ? counts.read(shiftDay(today, 1 - days)) : null, plays.puzzles(), plays.players(), plays.board(no, null, null)
    ]);
    ownerPage(res, 200, statsPage({
      days, counting, now, board, players, until: bank?.any(bank.size)?.date ?? null, totals: read && summarise(read.counts, read.times, today),
      puzzles: proved.flatMap((p) => { const day = playable(bank, p.no, now); return day ? [{ ...p, date: day.date, grade: day.grade }] : []; })
    }));
  }));

  // Its addresses under its first name, Last Ten, for links already shared.
  app.get('/last-ten/r/:code', (req, res) => { res.redirect(301, `/daily/r/${encodeURIComponent(String(req.params.code))}`); });
  app.get('/last-ten', (_req, res) => { res.redirect(301, '/daily'); });
  // The built file under its own name would show the mark instead of a preview.
  app.get(['/last-ten.html', '/daily/*', '/last-ten/*'], (_req, res) => { res.redirect(302, '/daily'); });

  return {
    sendIndex: run(async (_req, res) => { await sendPage(res, 'index.html', sitePreview(base)); }),
    stop: async () => { limiter.stop(); plays.stop(); await counts?.stop(); }
  };
}
