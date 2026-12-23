import { randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { replayDaily } from '@upndown/engine';
import { badgesBeforeLatest, computeStats, evaluateAchievements, gameScore, isValidTimeZone } from '@upndown/profile';
import { accountNameSchema, dailyDateOf, dailyDayNumber, dailyResultPayloadSchema, deckSizeOf, randomPresidentName, resultRowSchema, solitaireResultPayloadSchema, storedSettingsSchema, type ResultRow } from '@upndown/shared-types';
import { z } from 'zod';
import { buildSolitaireRow } from '../profile/result-rows.js';
import { toResultRow, toStoredRow } from '../profile/rows.js';
import type { ImportOutcome, ProfileStore } from '../profile/store.js';
import { createIpRateLimiter } from './http-rate-limit.js';
import type { AuthSettings } from './config.js';
import type { Provider } from './providers.js';
import {
  oauthStateCookieName, OAUTH_STATE_TTL_MS, extendedExpiry, hashToken, initialExpiry, newSessionToken, ownerMark, pkceChallenge,
  readCookie, safeEqual, sanitizeReturnPath, serializeCookie, sessionCookieName, sessionIdOf, signOAuthState,
  verifyOAuthState, SESSION_EXTEND_AFTER_MS
} from './sessions.js';

const SESSION_LOOKUP_TIMEOUT_MS = 1500;
const MAX_SOLITAIRE_RESULTS = 5000;
// Every row an account may hold, whatever its source. Past it an import stops adding rows.
const MAX_ACCOUNT_RESULTS = 10_000;
const IMPORT_MAX_ROWS = 250;
// The global JSON parser stops at 100 KB; this is the route's own, smaller, bound.
const IMPORT_MAX_BYTES = 90_000;
const HISTORY_PAGE = 50;
const DAY_MS = 24 * 3_600_000;
export const OWNER_PAGE = '/daily/stats';
// Where Google's answer leads: the session cookie is Strict, so it only arrives with a page our own page asks for.
export const OWNER_PAGE_IN = `${OWNER_PAGE}/in`;

type Log = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void;

export interface AuthServices {
  store: ProfileStore;
  providers: Map<string, Provider>;
  settings: AuthSettings;
}

export interface SessionInfo {
  userId: string;
  sessionId: string;
}

export interface AuthRouterOptions {
  // Null until the database answered: auth routes then answer 404 JSON instead of the client page.
  services: () => AuthServices | null;
  trustedProxyHops: number;
  log: Log;
  onSessionRevoked: (sessionId: string) => void;
  // Whether saving works: 'none' (no database by design), 'ok' or 'down'. Told to every visitor so the page can say so.
  storage?: () => 'none' | 'ok' | 'down';
}

export function createAuthRouter(options: AuthRouterOptions): {
  router: Router;
  stop: () => void;
  sessionFromCookie: (cookieHeader: string | undefined) => Promise<SessionInfo | null>;
  isOwner: (userId: string) => Promise<boolean>;
} {
  const { services, trustedProxyHops, log, onSessionRevoked } = options;
  const router = Router();
  const limiter = createIpRateLimiter(trustedProxyHops);

  router.get('/api/auth/config', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    const current = services();
    const storage = options.storage?.() ?? (current ? 'ok' : 'none');
    res.json(current ? { enabled: true, providers: [...current.providers.keys()], storage } : { enabled: false, providers: [], storage });
  });

  const withServices = (
    name: string,
    limit: number,
    windowMs: number,
    handler: (req: Request, res: Response, current: AuthServices) => Promise<void>
  ) => async (req: Request, res: Response): Promise<void> => {
    res.set('Cache-Control', 'no-store');
    const current = services();
    if (!current) {
      res.status(404).json({});
      return;
    }
    if (!limiter.allow(req, name, limit, windowMs)) {
      res.status(429).json({});
      return;
    }
    try {
      await handler(req, res, current);
    } catch (err) {
      log('error', 'auth.route_failed', { route: name, error: err instanceof Error ? err.message : 'unknown' });
      if (!res.headersSent) res.status(500).json({});
    }
  };

  const secureOf = (settings: AuthSettings): boolean => settings.publicBaseUrl.startsWith('https:');
  const clearCookie = (res: Response, name: string, path: string, secure: boolean): void => {
    res.append('Set-Cookie', serializeCookie(name, '', { maxAgeSec: 0, path, secure }));
  };
  const refreshSessionCookie = (req: Request, res: Response, session: { expiresAt: Date; extended: boolean }, settings: AuthSettings): void => {
    if (!session.extended) return;
    const secure = secureOf(settings);
    const token = readCookie(req.headers.cookie, sessionCookieName(secure));
    if (token) res.append('Set-Cookie', serializeCookie(sessionCookieName(secure), token, { maxAgeSec: Math.floor((session.expiresAt.getTime() - Date.now()) / 1000), path: '/', secure }));
  };

  // Looks the session up and slides its expiry. Null means "treat as guest".
  const resolveSession = async (
    cookieHeader: string | undefined,
    current: AuthServices,
    slide: boolean
  ): Promise<(SessionInfo & { expiresAt: Date; extended: boolean }) | null> => {
    const token = readCookie(cookieHeader, sessionCookieName(secureOf(current.settings)));
    if (!token) return null;
    const tokenHash = hashToken(token);
    const now = new Date();
    const stored = await current.store.findSession(tokenHash, now);
    if (!stored) return null;
    let { expiresAt } = stored;
    let extended = false;
    if (slide && now.getTime() - stored.lastSeenAt.getTime() > SESSION_EXTEND_AFTER_MS) {
      expiresAt = extendedExpiry(stored.createdAt, now);
      await current.store.touchSession(tokenHash, now, expiresAt);
      extended = true;
    }
    return { userId: stored.userId, sessionId: sessionIdOf(tokenHash), expiresAt, extended };
  };

  // The signed-in account Google has confirmed as OWNER_EMAIL. Nobody, where that is not set.
  const isOwner = async (userId: string): Promise<boolean> => {
    const current = services();
    if (!current?.settings.ownerEmail) return false;
    const mark = await current.store.getOwnerMark(userId);
    return mark !== null && safeEqual(mark, ownerMark(current.settings.stateSecret, userId, current.settings.ownerEmail));
  };

  router.get('/auth/:provider/start', withServices('auth.start', 10, 60_000, async (req, res, current) => {
    const provider = current.providers.get(String(req.params.provider));
    if (!provider) {
      res.status(404).json({});
      return;
    }
    const { settings } = current;
    const state = randomBytes(16).toString('hex');
    const verifier = randomBytes(32).toString('base64url');
    // The only sign-in that asks Google for an address.
    const owner = req.query.owner === '1' && settings.ownerEmail !== undefined;
    const cookie = signOAuthState(settings.stateSecret, {
      state,
      verifier,
      returnPath: owner ? OWNER_PAGE_IN : sanitizeReturnPath(req.query.return, settings.publicBaseUrl),
      ...(owner ? { owner } : {}),
      expiresAtMs: Date.now() + OAUTH_STATE_TTL_MS
    });
    res.append('Set-Cookie', serializeCookie(oauthStateCookieName(secureOf(settings)), cookie, { maxAgeSec: OAUTH_STATE_TTL_MS / 1000, path: '/', secure: secureOf(settings), sameSite: 'Lax' }));
    res.redirect(302, provider.startUrl({
      redirectUri: `${settings.publicBaseUrl}/auth/${provider.id}/callback`,
      state,
      codeChallenge: pkceChallenge(verifier),
      ...(owner ? { withEmail: true } : {})
    }));
  }));

  router.get('/auth/:provider/callback', withServices('auth.callback', 20, 60_000, async (req, res, current) => {
    const provider = current.providers.get(String(req.params.provider));
    if (!provider) {
      res.status(404).json({});
      return;
    }
    const { settings } = current;
    const secure = secureOf(settings);
    const fail = (kind: 'cancelled' | 'failed'): void => {
      clearCookie(res, oauthStateCookieName(secure), '/', secure);
      res.redirect(302, `${settings.publicBaseUrl}/?login=${kind}`);
    };

    if (typeof req.query.error === 'string') {
      log('info', 'auth.callback_denied', { error: req.query.error.slice(0, 40) });
      fail(req.query.error === 'access_denied' ? 'cancelled' : 'failed');
      return;
    }

    const saved = verifyOAuthState(settings.stateSecret, readCookie(req.headers.cookie, oauthStateCookieName(secure)), Date.now());
    const { code, state } = req.query;
    if (!saved || typeof code !== 'string' || typeof state !== 'string' || !safeEqual(state, saved.state)) {
      log('warn', 'auth.callback_rejected', { reason: saved ? 'state mismatch or missing code' : 'missing or invalid state cookie' });
      fail('failed');
      return;
    }

    try {
      const { accessToken } = await provider.exchangeCode({
        code,
        redirectUri: `${settings.publicBaseUrl}/auth/${provider.id}/callback`,
        codeVerifier: saved.verifier
      });
      // Tokens are used once and dropped. Only the provider's user id is kept.
      const profile = await provider.fetchProfile(accessToken);
      if (saved.owner && (!settings.ownerEmail || profile.email?.toLowerCase() !== settings.ownerEmail)) {
        // Not signed in either, and no account made: they asked for one page, and it is not theirs. The address is not kept.
        log('info', 'auth.owner_refused');
        clearCookie(res, oauthStateCookieName(secure), '/', secure);
        res.redirect(302, `${settings.publicBaseUrl}${OWNER_PAGE}?refused=1`);
        return;
      }
      const { userId } = await current.store.findOrCreateUser(provider.id, profile.id);
      if (saved.owner) await current.store.setOwnerMark(userId, ownerMark(settings.stateSecret, userId, settings.ownerEmail!));
      const token = newSessionToken();
      const expiresAt = initialExpiry(new Date());
      await current.store.createSession(userId, hashToken(token), expiresAt);
      clearCookie(res, oauthStateCookieName(secure), '/', secure);
      res.append('Set-Cookie', serializeCookie(sessionCookieName(secure), token, { maxAgeSec: Math.floor((expiresAt.getTime() - Date.now()) / 1000), path: '/', secure }));
      res.redirect(302, `${settings.publicBaseUrl}${saved.returnPath}`);
    } catch (err) {
      log('warn', 'auth.callback_failed', { error: err instanceof Error ? err.message : 'unknown' });
      fail('failed');
    }
  }));

  router.get('/api/me', withServices('api.me', 120, 60_000, async (req, res, current) => {
    const session = await resolveSession(req.headers.cookie, current, true);
    if (!session) {
      res.status(401).json({});
      return;
    }
    let stored = await current.store.getSettings(session.userId);
    if (!stored) {
      res.status(401).json({});
      return;
    }
    // Every account has a name: new ones, and ones made before names existed, get a random president mash-up.
    let playerName = typeof stored.playerName === 'string' && stored.playerName ? stored.playerName : null;
    if (!playerName) {
      playerName = await current.store.ensurePlayerName(session.userId, randomPresidentName());
      if (!playerName) {
        res.status(401).json({});
        return;
      }
      stored = { ...stored, playerName };
    }
    refreshSessionCookie(req, res, session, current.settings);
    const parsed = storedSettingsSchema.safeParse(stored);
    res.json({ userId: session.userId, playerName, nameConfirmed: (await current.store.getNameConfirmed(session.userId)) === true, settings: parsed.success ? parsed.data : { playerName }, ...((await isOwner(session.userId)) ? { owner: true } : {}) });
  }));

  // The whole document, last write wins. A body without a name keeps the stored one, so an account is never nameless.
  router.put('/api/me/settings', withServices('api.settings', 60, 60_000, async (req, res, current) => {
    if (!req.is('application/json') || req.headers.origin !== current.settings.publicBaseUrl) {
      res.status(403).json({});
      return;
    }
    const session = await resolveSession(req.headers.cookie, current, true);
    if (!session) {
      res.status(401).json({});
      return;
    }
    if (!limiter.allowUser(session.userId, 'api.settings', 30, 60_000)) {
      res.status(429).json({});
      return;
    }
    const body = storedSettingsSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'invalid settings' });
      return;
    }
    const existing = await current.store.getSettings(session.userId);
    if (!existing) {
      res.status(401).json({});
      return;
    }
    const next = { ...body.data, ...(body.data.playerName === undefined && typeof existing.playerName === 'string' ? { playerName: existing.playerName } : {}) };
    // Changing the name is choosing one. Re-sending the stored name (the sync does on every save) is not.
    const renamed = body.data.playerName !== undefined && body.data.playerName !== existing.playerName;
    await current.store.replaceSettings(session.userId, next, { confirmName: renamed });
    refreshSessionCookie(req, res, session, current.settings);
    res.json({ settings: next });
  }));

  // First sign-in: the player types a name or accepts the suggested one. Either way it is now theirs.
  router.put('/api/me/name', withServices('api.name', 30, 60_000, async (req, res, current) => {
    if (!req.is('application/json') || req.headers.origin !== current.settings.publicBaseUrl) {
      res.status(403).json({});
      return;
    }
    const session = await resolveSession(req.headers.cookie, current, true);
    if (!session) {
      res.status(401).json({});
      return;
    }
    if (!limiter.allowUser(session.userId, 'api.name', 10, 60_000)) {
      res.status(429).json({});
      return;
    }
    const body = z.object({ playerName: accountNameSchema }).safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'invalid name' });
      return;
    }
    if (!(await current.store.confirmPlayerName(session.userId, body.data.playerName))) {
      res.status(401).json({});
      return;
    }
    refreshSessionCookie(req, res, session, current.settings);
    res.json({ playerName: body.data.playerName, nameConfirmed: true });
  }));

  // The end of a solitaire game, from a signed-in browser. Solitaire itself needs no server: this is the only time it asks
  // for one, and only to save the result. The game id makes a retry harmless.
  router.post('/api/me/solitaire-results', withServices('api.solitaire', 60, 60_000, async (req, res, current) => {
    if (!req.is('application/json') || req.headers.origin !== current.settings.publicBaseUrl) {
      res.status(403).json({});
      return;
    }
    const session = await resolveSession(req.headers.cookie, current, true);
    if (!session) {
      res.status(401).json({});
      return;
    }
    if (!limiter.allowUser(session.userId, 'api.solitaire', 30, 60_000)) {
      res.status(429).json({});
      return;
    }
    // A result is a few hundred bytes. The parser upstream allows far more, so this is where an oversized body stops.
    if (JSON.stringify(req.body ?? null).length > 4096) {
      res.status(413).json({});
      return;
    }
    const body = solitaireResultPayloadSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'invalid result' });
      return;
    }
    // The browser's own clock says when it ended. A game finished offline may be sent later, so the past is allowed
    // (within reason), but a result from the future is not.
    const now = Date.now();
    if (body.data.endedAtMs > now + 5 * 60_000 || body.data.endedAtMs < now - 400 * 24 * 3_600_000) {
      res.status(400).json({ error: 'invalid result' });
      return;
    }
    // Nothing stops a script making a new game id every few seconds, and each row is stored for good. A real player never
    // gets near this; past it, saving stops rather than the table growing.
    if ((await current.store.countResults(session.userId, 'solitaire')) >= MAX_SOLITAIRE_RESULTS) {
      res.status(409).json({ error: 'history full' });
      return;
    }
    refreshSessionCookie(req, res, session, current.settings);
    const [outcome] = await current.store.recordResults([buildSolitaireRow(session.userId, body.data)]);
    log('info', 'game.results_recorded', { runId: body.data.gameId, rows: 1, mode: 'solitaire', inserted: outcome?.outcome === 'inserted' ? 1 : 0, duplicate: outcome?.outcome === 'duplicate' ? 1 : 0, userMissing: outcome?.outcome === 'user_missing' ? 1 : 0, failed: outcome?.outcome === 'failed' ? 1 : 0 });
    if (outcome?.outcome === 'inserted' || outcome?.outcome === 'duplicate') {
      res.json({ outcome: outcome.outcome });
    } else if (outcome?.outcome === 'user_missing') {
      res.status(401).json({});
    } else {
      res.status(500).json({});
    }
  }));

  // The Daily Deal's score, from a signed-in browser: the first score for a day is kept. Only today and yesterday (UTC) are
  // taken, so a player in any time zone can send the day they played, but nobody can fill in days gone by.
  router.post('/api/me/daily', withServices('api.daily', 60, 60_000, async (req, res, current) => {
    if (!req.is('application/json') || req.headers.origin !== current.settings.publicBaseUrl) {
      res.status(403).json({});
      return;
    }
    const session = await resolveSession(req.headers.cookie, current, true);
    if (!session) {
      res.status(401).json({});
      return;
    }
    if (!limiter.allowUser(session.userId, 'api.daily', 20, 60_000)) {
      res.status(429).json({});
      return;
    }
    const body = dailyResultPayloadSchema.safeParse(req.body);
    const today = dailyDateOf(Date.now());
    const yesterday = dailyDateOf(Date.now() - 86_400_000);
    if (!body.success || (body.data.date !== today && body.data.date !== yesterday)) {
      res.status(400).json({ error: 'invalid result' });
      return;
    }
    // The score is worked out here from the plays, replayed on the day's deck: a play that is not legal refuses the result.
    // A game that is still going was left before the end, which counts as lost with the cards still left.
    const played = replayDaily(body.data.date, body.data.plays);
    const score = played && gameScore({
      outcome: played.gamePhase === 'won' ? 'won' : 'lost',
      cardsTotal: deckSizeOf(played.settings),
      cardsLeft: played.drawPile.length + played.players.reduce((sum, p) => sum + p.hand.length, 0)
    });
    if (score === null) {
      res.status(400).json({ error: 'invalid result' });
      return;
    }
    refreshSessionCookie(req, res, session, current.settings);
    const outcome = await current.store.recordDaily(session.userId, body.data.date, score);
    if (outcome === 'user_missing') {
      res.status(401).json({});
      return;
    }
    log('info', 'daily.recorded', { date: body.data.date, duplicate: outcome === 'duplicate' });
    res.json({ outcome });
  }));

  // How a day's Daily Deal scores spread, as counts in bins: no names, no ids, open to anyone. Days after tomorrow (UTC) do
  // not exist yet.
  router.get('/api/daily/:date', withServices('api.dailySpread', 120, 60_000, async (req, res, current) => {
    const date = String(req.params.date ?? '');
    const day = dailyDayNumber(date);
    if (day === null || date > dailyDateOf(Date.now() + 86_400_000)) {
      res.status(400).json({ error: 'invalid date' });
      return;
    }
    res.json({ date, spread: await current.store.dailySpread(date) });
  }));

  // A signed-in GET of the player's own profile data. Null means the reply was already sent (guest, throttled).
  const profileSession = async (req: Request, res: Response, current: AuthServices, name: string): Promise<SessionInfo | null> => {
    const session = await resolveSession(req.headers.cookie, current, true);
    if (!session) {
      res.status(401).json({});
      return null;
    }
    if (!limiter.allowUser(session.userId, name, 60, 60_000)) {
      res.status(429).json({});
      return null;
    }
    refreshSessionCookie(req, res, session, current.settings);
    return session;
  };
  // The time zone the player's device is in. Absent means UTC; a name the platform does not know is refused, not guessed.
  const timeZoneOf = (req: Request): string | null => {
    const tz = typeof req.query.tz === 'string' && req.query.tz !== '' ? req.query.tz : 'UTC';
    return isValidTimeZone(tz) ? tz : null;
  };
  const rowsOf = async (current: AuthServices, userId: string): Promise<ResultRow[]> => (await current.store.listResults(userId)).map(toResultRow);

  router.get('/api/me/stats', withServices('api.stats', 120, 60_000, async (req, res, current) => {
    const tz = timeZoneOf(req);
    if (!tz) { res.status(400).json({ error: 'invalid time zone' }); return; }
    const session = await profileSession(req, res, current, 'api.stats');
    if (!session) return;
    res.json({ stats: computeStats(await rowsOf(current, session.userId), { tz, now: Date.now() }) });
  }));

  router.get('/api/me/achievements', withServices('api.achievements', 120, 60_000, async (req, res, current) => {
    const tz = timeZoneOf(req);
    if (!tz) { res.status(400).json({ error: 'invalid time zone' }); return; }
    const session = await profileSession(req, res, current, 'api.achievements');
    if (!session) return;
    const rows = await rowsOf(current, session.userId);
    const ctx = { tz, now: Date.now(), signedIn: true };
    // beforeLatest is the same badges without the newest game, so the page can show what that game changed.
    res.json({ badges: evaluateAchievements(rows, ctx), beforeLatest: badgesBeforeLatest(rows, ctx) });
  }));

  // History, newest first. The cursor is "<endedAtMs>:<gameId>" from the previous page's `next`.
  router.get('/api/me/games', withServices('api.games', 120, 60_000, async (req, res, current) => {
    const raw = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const match = raw === null ? null : /^(\d{1,15}):([A-Za-z0-9_-]{1,64})$/.exec(raw);
    if (raw !== null && !match) { res.status(400).json({ error: 'invalid cursor' }); return; }
    const session = await profileSession(req, res, current, 'api.games');
    if (!session) return;
    const cursor = match ? { endedAtMs: Number(match[1]), gameId: match[2]! } : null;
    const page = await current.store.listResultsPage(session.userId, cursor, HISTORY_PAGE + 1);
    const rows = page.slice(0, HISTORY_PAGE).map(toResultRow);
    const last = rows[rows.length - 1];
    res.json({ rows, next: page.length > HISTORY_PAGE && last ? `${last.endedAtMs}:${last.gameId}` : null });
  }));

  // A guest's finished games, added to the account the guest has just signed in to. Every row is checked as a solitaire result
  // is; a row that fails is reported, not stored, and the rest still go in. The game id makes a retry harmless.
  router.post('/api/me/history-import', withServices('api.import', 120, 60_000, async (req, res, current) => {
    if (!req.is('application/json') || req.headers.origin !== current.settings.publicBaseUrl) {
      res.status(403).json({});
      return;
    }
    const session = await resolveSession(req.headers.cookie, current, true);
    if (!session) {
      res.status(401).json({});
      return;
    }
    if (!limiter.allowUser(session.userId, 'api.import', 30, 60_000)) {
      res.status(429).json({});
      return;
    }
    if (JSON.stringify(req.body ?? null).length > IMPORT_MAX_BYTES) {
      res.status(413).json({});
      return;
    }
    const body = z.object({ rows: z.array(z.unknown()).max(IMPORT_MAX_ROWS) }).safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'invalid import' });
      return;
    }
    const now = Date.now();
    const results: Array<ImportOutcome | null> = [];
    const accepted: Array<{ at: number; row: ReturnType<typeof toStoredRow> }> = [];
    for (const [index, raw] of body.data.rows.entries()) {
      const parsed = resultRowSchema.safeParse(raw);
      const id = parsed.success ? parsed.data.gameId : String((raw as { gameId?: unknown } | null)?.gameId ?? '').slice(0, 64);
      // A game finished long ago may be sent late, but not from the future, and not from before the window.
      if (!parsed.success || parsed.data.endedAtMs > now + 5 * 60_000 || parsed.data.endedAtMs < now - 730 * DAY_MS) {
        results.push({ gameId: id, status: 'rejected', reason: 'invalid' });
        continue;
      }
      results.push(null);
      accepted.push({ at: index, row: toStoredRow(session.userId, parsed.data) });
    }
    const stored = accepted.length > 0 ? await current.store.importResults(session.userId, accepted.map((a) => a.row), MAX_ACCOUNT_RESULTS) : [];
    accepted.forEach((a, i) => { results[a.at] = stored[i] ?? { gameId: a.row.gameId, status: 'rejected', reason: 'failed' }; });
    refreshSessionCookie(req, res, session, current.settings);
    const final = results as ImportOutcome[];
    log('info', 'history.imported', { rows: final.length, inserted: final.filter((r) => r.status === 'inserted').length, duplicate: final.filter((r) => r.status === 'duplicate').length, rejected: final.filter((r) => r.status === 'rejected').length });
    res.json({ results: final });
  }));

  router.post('/api/auth/logout', withServices('api.logout', 20, 60_000, async (req, res, current) => {
    const { settings } = current;
    // A cross-site form or fetch cannot set a JSON content type with a matching Origin.
    if (!req.is('application/json') || req.headers.origin !== settings.publicBaseUrl) {
      res.status(403).json({});
      return;
    }
    const secure = secureOf(settings);
    const token = readCookie(req.headers.cookie, sessionCookieName(secure));
    if (token) {
      const tokenHash = hashToken(token);
      await current.store.revokeSession(tokenHash);
      onSessionRevoked(sessionIdOf(tokenHash));
    }
    clearCookie(res, sessionCookieName(secure), '/', secure);
    res.json({ ok: true });
  }));

  // For the socket handshake: reads the session without sliding its expiry and never throws.
  // The handshake waits on this, so a stuck database must not hold every new connection: after a moment, a guest.
  const sessionFromCookie = async (cookieHeader: string | undefined): Promise<SessionInfo | null> => {
    const current = services();
    if (!current) return null;
    let timer: NodeJS.Timeout | undefined;
    const gaveUp = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        log('warn', 'auth.session_lookup_timeout', {});
        resolve(null);
      }, SESSION_LOOKUP_TIMEOUT_MS);
    });
    try {
      const lookup = resolveSession(cookieHeader, current, false).then((session) => (session ? { userId: session.userId, sessionId: session.sessionId } : null));
      return await Promise.race([lookup, gaveUp]);
    } catch (err) {
      log('warn', 'auth.session_lookup_failed', { error: err instanceof Error ? err.message : 'unknown' });
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  return { router, isOwner, stop: limiter.stop, sessionFromCookie };
}
