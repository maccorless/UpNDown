import cors from 'cors';
import express from 'express';
import { createServer } from 'node:http';
import path from 'node:path';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { z } from 'zod';
import {
  cardLookupPayloadSchema,
  fullMontyPayloadSchema,
  createGamePayloadSchema,
  joinGamePayloadSchema,
  kickPlayerPayloadSchema,
  removeRobotPayloadSchema,
  requestJoinPayloadSchema,
  resolveJoinPayloadSchema,
  skipPayloadSchema,
  setAutoMarkPayloadSchema,
  tradePayloadSchema,
  playCardPayloadSchema,
  rejoinGamePayloadSchema,
  setReactionPayloadSchema,
  updateSettingsPayloadSchema
} from '@upndown/shared-types';
import type { CheatUsedEvent, JoinRequestEvent, JoinResolvedEvent, MontyCell, ReactionNoticeEvent } from '@upndown/shared-types';
import { createAuthRuntime, type AuthTestOverrides } from './auth/runtime.js';
import { createIpRateLimiter } from './auth/http-rate-limit.js';
import { resolveClientIp } from './client-ip.js';
import { GameManager, RejoinRefused, specialOf } from './game-manager.js';
import { loadHintAdvisor, loadRobotBrain } from './robot-brain.js';
import { loadTableRobot, type TableRobot } from './table-robot/index.js';
import { logMessage, playerMessage } from './payload-error.js';
import { pickRobotPause, robotPauseFromEnv } from './robot-pause.js';
import { toPlayerView } from './player-view.js';
import { AdvisoryLock, type WriterLock } from './live/advisory-lock.js';
import { PgGameStore, type GameStore } from './live/game-store.js';
import { LivePersistence } from './live/persistence.js';
import { mountLastTen } from './last-ten/mount.js';
import { mountPlayStats } from './play-stats/mount.js';

const gameIdSchema = z.object({ gameId: z.string().length(6).regex(/^[A-Z0-9]{6}$/) });
const runtimeEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  ALLOWED_ORIGINS: z.string().optional(),
  CLIENT_DIST_DIR: z.string().min(1).optional(),
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).optional(),
  DEPLOY_TARGET: z.enum(['skiff', 'railway']).optional()
});

// Reverse proxies in front of the server per platform (Skiff: ALB + APISIX). Explicit TRUSTED_PROXY_HOPS wins.
const proxyHopsByTarget = { skiff: 2, railway: 1 } as const;

// A refused rejoin says why in `reason`: 'gone' (the seat cannot be taken back) and 'kicked' (the host removed it) are final, so the
// client stops trying. A failure with no reason, such as a rate limit, may be retried.
const JOIN_REQUEST_TTL_MS = 2 * 60 * 1000;

type Ack<T> = (response: { ok: true; data: T } | { ok: false; error: string; reason?: 'gone' | 'kicked' }) => void;
type LogLevel = 'info' | 'warn' | 'error';

// Socket.IO passes a non-function last client argument through as `ack`, so check the type at runtime.
function reply<T>(ack: Ack<T> | undefined, response: Parameters<Ack<T>>[0]): void {
  if (typeof ack === 'function') {
    ack(response);
  }
}

interface RuntimeConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  allowedOrigins: string[];
  clientDistDir: string | undefined;
  trustedProxyHops: number;
}

interface RateLimitRule {
  limit: number;
  windowMs: number;
}

const eventRateLimits: Record<
  | 'game:create'
  | 'game:join'
  | 'game:rejoin'
  | 'game:rejoinMine'
  | 'game:mySeats'
  | 'game:lookup'
  | 'game:listJoinable'
  | 'game:start'
  | 'game:playCard'
  | 'game:createInvite'
  | 'game:requestJoin'
  | 'game:resolveJoin'
  | 'game:addRobot'
  | 'game:removeRobot'
  | 'game:skip'
  | 'game:hint'
  | 'game:setAutoMark'
  | 'game:trade'
  | 'game:endTurn'
  | 'game:undoPlay'
  | 'game:endGame'
  | 'game:updateSettings'
  | 'game:leave'
  | 'game:kickPlayer'
  | 'game:setReaction'
  | 'game:cardLookup'
  | 'game:fullMonty'
  | 'game:playAgain',
  RateLimitRule
> = {
  'game:create':         { limit: 5,  windowMs: 60_000 },
  'game:join':           { limit: 10, windowMs: 10_000 },
  'game:rejoin':         { limit: 5,  windowMs: 30_000 },
  'game:rejoinMine':     { limit: 10, windowMs: 30_000 },
  'game:mySeats':        { limit: 10, windowMs: 30_000 },
  'game:lookup':         { limit: 20, windowMs: 10_000 },
  'game:listJoinable':   { limit: 30, windowMs: 10_000 },
  'game:start':          { limit: 10, windowMs: 30_000 },
  'game:playCard':       { limit: 60, windowMs: 10_000 },
  'game:createInvite':   { limit: 10, windowMs: 30_000 },
  'game:requestJoin':    { limit: 5,  windowMs: 30_000 },
  'game:resolveJoin':    { limit: 20, windowMs: 10_000 },
  'game:addRobot':       { limit: 10, windowMs: 10_000 },
  'game:removeRobot':    { limit: 10, windowMs: 10_000 },
  'game:skip':           { limit: 10, windowMs: 10_000 },
  'game:hint':           { limit: 20, windowMs: 10_000 },
  'game:setAutoMark':    { limit: 10, windowMs: 10_000 },
  'game:trade':          { limit: 10, windowMs: 10_000 },
  'game:endTurn':        { limit: 30, windowMs: 10_000 },
  'game:undoPlay':       { limit: 30, windowMs: 10_000 },
  'game:endGame':        { limit: 10, windowMs: 30_000 },
  'game:updateSettings': { limit: 20, windowMs: 10_000 },
  'game:leave':          { limit: 10, windowMs: 30_000 },
  'game:kickPlayer':     { limit: 10, windowMs: 10_000 },
  'game:setReaction':    { limit: 20, windowMs: 10_000 },
  'game:cardLookup':     { limit: 10, windowMs: 10_000 },
  'game:fullMonty':      { limit: 10, windowMs: 10_000 },
  'game:playAgain':      { limit: 10, windowMs: 30_000 }
};

// Per client IP, on top of the per-socket limits: reconnecting resets a socket's bucket, so these stop id guessing.
// The server-wide limit for each per-address limit is this many times it (see passesIpRateLimit).
export const SERVER_WIDE_FACTOR = 10;
const SERVER_WIDE_KEY = 'ip:*server*';
const ipRateLimits: Partial<Record<keyof typeof eventRateLimits, RateLimitRule>> = {
  'game:lookup': { limit: 60, windowMs: 10_000 },
  'game:join':   { limit: 30, windowMs: 10_000 },
  'game:requestJoin': { limit: 20, windowMs: 30_000 },
  'game:create': { limit: 10, windowMs: 10 * 60_000 }
};

function parseAllowedOrigins(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  return raw.split(',').map((origin) => origin.trim()).filter((origin) => origin.length > 0);
}

function loadRuntimeConfig(portOverride?: number): RuntimeConfig {
  const parsed = runtimeEnvSchema.parse({
    NODE_ENV: process.env.NODE_ENV,
    PORT: process.env.PORT,
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
    CLIENT_DIST_DIR: process.env.CLIENT_DIST_DIR,
    TRUSTED_PROXY_HOPS: process.env.TRUSTED_PROXY_HOPS,
    DEPLOY_TARGET: process.env.DEPLOY_TARGET
  });

  const configuredOrigins = parseAllowedOrigins(parsed.ALLOWED_ORIGINS);
  if (parsed.NODE_ENV === 'production' && configuredOrigins.length === 0) {
    throw new Error('ALLOWED_ORIGINS is required in production.');
  }

  return {
    nodeEnv: parsed.NODE_ENV,
    port: portOverride ?? parsed.PORT,
    allowedOrigins: configuredOrigins.length > 0
      ? configuredOrigins
      : ['http://localhost:5173', 'http://127.0.0.1:5173'],
    clientDistDir: parsed.CLIENT_DIST_DIR ? path.resolve(parsed.CLIENT_DIST_DIR) : undefined,
    trustedProxyHops: parsed.TRUSTED_PROXY_HOPS
      ?? (parsed.DEPLOY_TARGET ? proxyHopsByTarget[parsed.DEPLOY_TARGET] : 0)
  };
}

function log(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const record = {
    ts: new Date().toISOString(),
    level,
    event,
    ...fields
  };
  const line = JSON.stringify(record);
  if (level === 'error') {
    console.error(line);
    return;
  }
  if (level === 'warn') {
    console.warn(line);
    return;
  }
  console.log(line);
}

// `live` is for tests: a store and lock to save games with. In production they are made from the database once it is usable.
export function createRealtimeServer(
  port?: number,
  authOverrides?: AuthTestOverrides,
  timing: { noticeMs?: number; kickMs?: number; robotDelayMs?: number; joinRequestTtlMs?: number; tableRobot?: TableRobot | null } = {},
  live?: { store: GameStore; lock: WriterLock; intervalMs?: number; retryMs?: number }
) {
  const config = loadRuntimeConfig(port);
  const isOriginAllowed = (origin: string | undefined): boolean => {
    if (!origin) {
      return true;
    }
    return config.allowedOrigins.includes(origin);
  };
  const corsOriginHandler: cors.CorsOptions['origin'] = (origin, callback) => {
    if (isOriginAllowed(origin ?? undefined)) {
      callback(null, true);
      return;
    }
    // Name the origin: the bare error says nothing about who was refused. Cap it, since the header is client-controlled.
    log('warn', 'cors.origin_rejected', { origin: String(origin).slice(0, 200) });
    callback(new Error('Origin not allowed by CORS'));
  };

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  const appCors = cors({ origin: corsOriginHandler });
  // Before the app-wide CORS rule: its feed, pictures and embed are for other sites. The login runtime is made below.
  const lastTen = mountLastTen(app, {
    env: process.env, log, trustedProxyHops: config.trustedProxyHops, allowedOrigins: config.allowedOrigins, clientDistDir: config.clientDistDir,
    cors: appCors, legacyRedirect: (req, res, next) => auth.legacyRedirect(req, res, next), pool: () => auth.pool(),
    userOf: async (cookie) => (await auth.sessionFromCookie(cookie))?.userId ?? null,
    ownerOf: (cookie) => auth.ownerFromCookie(cookie)
  });
  app.use(appCors);
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'upndown-server', uptimeSec: Math.floor(process.uptime()) });
  });

  const auth = createAuthRuntime(process.env, log, { trustedProxyHops: config.trustedProxyHops, ...(authOverrides ? { overrides: authOverrides } : {}) });
  // Before the static handler and the single-page fallback, which would otherwise answer these paths.
  app.use(auth.legacyRedirect);
  app.use(auth.router);
  // An unknown API or auth path is an error, not the client page the catch-all below would hand back with a 200.
  // Whether a seat saved on this device can still be taken back, so the front page offers only live games. Plain HTTP and read
  // only: the front page has no socket open, and this does not take the seat.
  const seatCheckLimiter = createIpRateLimiter(config.trustedProxyHops);
  app.post('/api/seat-check', (req, res) => {
    if (!seatCheckLimiter.allow(req, 'seat-check', 60, 60_000)) {
      res.status(429).json({ live: false });
      return;
    }
    const parsed = rejoinGamePayloadSchema.safeParse(req.body);
    res.json({ live: parsed.success && manager.seatIsLive(parsed.data.gameId, parsed.data.previousPlayerId, parsed.data.rejoinToken) });
  });
  const playStats = mountPlayStats(app, {
    log, trustedProxyHops: config.trustedProxyHops, pool: () => auth.pool(), ownerOf: (cookie) => auth.ownerFromCookie(cookie),
    signedIn: async (cookie) => (await auth.sessionFromCookie(cookie)) !== null
  });
  app.use(['/api', '/auth'], (_req, res) => { res.status(404).json({}); });

  // Single-container deploys (Skiff) serve the built client from the socket server's origin.
  const { clientDistDir } = config;
  if (clientDistDir) {
    app.get('/index.html', lastTen.sendIndex);
    app.use(express.static(clientDistDir, { index: false }));
    app.get('*', lastTen.sendIndex);
  }

  const httpServer = createServer(app);
  // Node stops listening for errors on a socket once it hands it to 'upgrade'. A client that resets the connection
  // before engine.io picks the socket up (or one that asks to upgrade on another path) must not leave an error with no
  // listener, which would reach the uncaught-exception handler and stop the server. Registered before Socket.IO's own.
  httpServer.on('upgrade', (_req, socket) => {
    socket.on('error', () => socket.destroy());
  });
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: corsOriginHandler
    },
    // Messages here are a few hundred bytes. The default is 1 MB per message.
    maxHttpBufferSize: 16 * 1024
  });

  // A signed-in browser's cookie rides along on the websocket upgrade. The user id stays on the server:
  // `playerId` is still the socket id, and no other player ever sees it. A bad lookup means guest, never a refusal.
  io.use(async (socket, next) => {
    const session = await auth.sessionFromCookie(socket.handshake.headers.cookie);
    if (session) {
      socket.data.userId = session.userId;
      socket.data.sessionId = session.sessionId;
    }
    next();
  });
  auth.onSessionRevoked((sessionId) => {
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.sessionId === sessionId) {
        delete socket.data.userId;
        delete socket.data.sessionId;
      }
    }
  });

  const tableRobot = timing.tableRobot !== undefined ? timing.tableRobot : loadTableRobot(process.env, (message, level) => log(level, 'robots.table', { message }));
  const manager = new GameManager({ tableRobot, onResults: (rows) => auth.recordResults(rows), onPlayed: playStats.played, robotBrain: loadRobotBrain(process.env, (message) => log('info', 'robots.brain', { message })), hintAdvisor: loadHintAdvisor(process.env, (message) => log('info', 'hints.brain', { message })), ...timing });
  // The account behind a socket, from the session cookie at the handshake. Guests have none.
  const userIdOf = (socket: Socket): string | undefined => (typeof socket.data.userId === 'string' ? socket.data.userId : undefined);
  // A connection is in one game at a time. A seat in a lobby or a finished game is simply left (the client forgot to);
  // a game in progress cannot be left, so starting or joining another is refused (leaveGame throws, and says why).
  const leaveStaleSeat = (socket: Socket, exceptGameId?: string): void => {
    const stale = manager.seatedGameOf(socket.id);
    if (!stale || stale === exceptGameId) return;
    let remaining: ReturnType<typeof manager.leaveGame>;
    try {
      remaining = manager.leaveGame(socket.id, stale);
    } catch {
      throw new Error('You are already in a game that is still being played.');
    }
    manager.clearPlayerReactions(stale, socket.id);
    socket.leave(stale);
    if (remaining) broadcastState(stale, remaining);
  };

  // What a viewer sees: their own hand only, plus who has dropped and what they may do about it.
  const viewOf = (state: Parameters<typeof toPlayerView>[0], viewerId: string) =>
    toPlayerView(state, viewerId, manager.reconnectionFor(state.gameId, viewerId), manager.runIdOf(state.gameId));
  const broadcastState = (gameId: string, state: Parameters<typeof toPlayerView>[0]): void => {
    for (const socketId of io.sockets.adapter.rooms.get(gameId) ?? []) {
      io.to(socketId).emit('game:updated', viewOf(state, socketId));
    }
    applyReactionSync(gameId);
    scheduleRobot(gameId);
  };

  // Robots' and auto-marks' marks change without anyone asking: the table is told when the board moved, and when a person's really love is new.
  const applyReactionSync = (gameId: string): void => {
    const sync = manager.syncRobotReactions(gameId);
    if (sync.changed) io.to(gameId).emit('game:reactionsUpdated', manager.getReactions(gameId));
    for (const { playerId, pileId } of sync.reallyLoved) announceReallyLove(gameId, playerId, pileId);
  };
  const announceReallyLove = (gameId: string, playerId: string, pileId: number): void => {
    const playerName = manager.playerNameOf(gameId, playerId);
    io.to(gameId).emit('game:reactionNotice', { playerId, playerName, pileId } satisfies ReactionNoticeEvent);
  };

  // Robots. When it is a robot's turn and a person is at the table, one step is planned a human-feeling moment ahead. The
  // step names the exact moment it was planned for (the run, whose turn, how far into it), so one planned for a moment that
  // has passed does nothing. Each step goes through the manager like a person's move and is broadcast, which plans the next.
  const robotTimers = new Set<NodeJS.Timeout>();
  const robotPlanned = new Map<string, string>();
  const robotPause = robotPauseFromEnv();
  let stopped = false;
  // A pause after EACH robot step (every card it plays and its end of turn, not once per turn), in which the others (people, and robots re-marking their piles) can react. Tests fix it with timing.robotDelayMs.
  const robotDelay = (gameId: string): number => timing.robotDelayMs ?? pickRobotPause(robotPause, manager.hasHumanSeat(gameId), Math.random, manager.peekState(gameId)?.settings.robotPauseMs);
  const scheduleRobot = (gameId: string): void => {
    const due = manager.robotToAct(gameId);
    if (stopped || !due || robotPlanned.get(gameId) === due.turnKey) return;
    robotPlanned.set(gameId, due.turnKey);
    const timer = setTimeout(() => {
      robotTimers.delete(timer);
      const from = performance.now();
      const thinking = manager.askTableRobot(gameId, due.turnKey);
      if (!thinking) { act(null); return; }
      // The step stays planned while it thinks, so nothing plans it twice.
      void thinking.then((move) => { if (!stopped) act({ ms: Math.round(performance.now() - from), move }); });
    }, robotDelay(gameId));
    const act = (thought: { ms: number; move: Parameters<typeof manager.robotStep>[2] } | null): void => {
      if (robotPlanned.get(gameId) === due.turnKey) robotPlanned.delete(gameId);
      const done = manager.robotStep(gameId, due.turnKey, thought?.move ?? null);
      const state = manager.peekState(gameId);
      if (!done || !state) return;
      if (done.special) io.to(gameId).emit('game:specialPlay', { pileId: done.special.pileId, playerId: done.robotId, lifeline: done.special.lifeline });
      // Marks are brought up to date in broadcastState: a person's own marks stay up through their turn.
      if (done.step === 'skip' || done.step === 'trade') announceCheatBy(gameId, done.robotId, done.step);
      log('info', 'game.robot_step', { gameId, step: done.step, ...(thought ? { tableRobot: thought.move ? 'moved' : 'no answer', ms: thought.ms } : {}) });
      broadcastState(gameId, state);
    };
    timer.unref();
    robotTimers.add(timer);
  };
  const announceCheatBy = (gameId: string, playerId: string, kind: CheatUsedEvent['kind']): void => {
    const player = manager.peekState(gameId)?.players.find((p) => p.id === playerId);
    if (player) io.to(gameId).emit('game:cheatUsed', { playerId: player.id, playerName: player.name, kind } satisfies CheatUsedEvent);
  };
  // A dropped player appears to the others after the notice time, and may be kicked after the kick time, so the room is
  // sent a fresh view at each of those moments. A timer that fires after the player came back only sends a harmless update.
  const reconnectionTimers = new Set<NodeJS.Timeout>();
  // A table with robots and no person left is over after the kick time, rather than robots playing on unwatched.
  const abandonLater = (gameId: string): void => {
    const timer = setTimeout(() => {
      reconnectionTimers.delete(timer);
      if (manager.abandonIfOnlyRobotsRemain(gameId)) log('info', 'game.abandoned_robots_only', { gameId });
    }, (timing.kickMs ?? 90_000) + 100);
    timer.unref();
    reconnectionTimers.add(timer);
  };
  const rebroadcastLater = (gameId: string, delayMs: number): void => {
    const timer = setTimeout(() => {
      reconnectionTimers.delete(timer);
      const state = manager.peekState(gameId);
      if (state) broadcastState(gameId, state);
    }, delayMs + 50);
    timer.unref();
    reconnectionTimers.add(timer);
  };
  // Saving games in progress so they survive a restart. Needs the database (or, in tests, a store and a lock).
  let persistence: LivePersistence | undefined;
  const startPersistence = (store: GameStore, lock: WriterLock, extra: { intervalMs?: number; retryMs?: number } = {}): void => {
    if (persistence) return;
    persistence = new LivePersistence({
      manager, store, lock, log, ...extra,
      // After a restart every seat is a dropped connection: tell the table at the usual moments.
      onLoaded: (gameIds) => {
        for (const gameId of gameIds) {
          rebroadcastLater(gameId, timing.noticeMs ?? 10_000);
          rebroadcastLater(gameId, timing.kickMs ?? 90_000);
          abandonLater(gameId);
        }
      }
    });
    auth.degradedWhen(() => persistence?.status() === 'down');
    persistence.start();
  };
  if (live) {
    startPersistence(live.store, live.lock, { ...(live.intervalMs !== undefined ? { intervalMs: live.intervalMs } : {}), ...(live.retryMs !== undefined ? { retryMs: live.retryMs } : {}) });
  } else {
    auth.onEnabled(() => {
      const pool = auth.pool();
      const url = auth.databaseUrl();
      if (pool && url) startPersistence(new PgGameStore(pool), new AdvisoryLock(url));
    });
  }
  const connectedPlayerIds = new Set<string>();
  const rateBuckets = new Map<string, Map<string, { windowStartMs: number; count: number }>>();

  const clientIpOf = (socket: Socket): string =>
    resolveClientIp(socket.handshake.headers['x-forwarded-for'], socket.handshake.address, config.trustedProxyHops);

  const passesRateLimit = (
    socketId: string,
    eventName: keyof typeof eventRateLimits,
    rule: RateLimitRule = eventRateLimits[eventName]
  ): boolean => {
    const now = Date.now();
    let socketBuckets = rateBuckets.get(socketId);
    if (!socketBuckets) {
      socketBuckets = new Map();
      rateBuckets.set(socketId, socketBuckets);
    }

    const bucket = socketBuckets.get(eventName);
    if (!bucket || now - bucket.windowStartMs >= rule.windowMs) {
      socketBuckets.set(eventName, { windowStartMs: now, count: 1 });
      return true;
    }

    if (bucket.count >= rule.limit) {
      return false;
    }

    bucket.count += 1;
    socketBuckets.set(eventName, bucket);
    return true;
  };
  // Per client address, and then for the whole server at SERVER_WIDE_FACTOR times that. The address comes from
  // X-Forwarded-For, which a client can pad when TRUSTED_PROXY_HOPS is more than the real proxies; the server-wide limit
  // holds however the address is spoofed, so fresh addresses cannot add capacity without end.
  const passesIpRateLimit = (socket: Socket, eventName: keyof typeof eventRateLimits): boolean => {
    const rule = ipRateLimits[eventName];
    if (!rule) return true;
    return passesRateLimit(`ip:${clientIpOf(socket)}`, eventName, rule)
      && passesRateLimit(SERVER_WIDE_KEY, eventName, { limit: rule.limit * SERVER_WIDE_FACTOR, windowMs: rule.windowMs });
  };
  const cleanupTimer = setInterval(() => {
    const nowMs = Date.now();
    for (const [key, buckets] of rateBuckets) {
      if (!key.startsWith('ip:')) continue;
      for (const [eventName, bucket] of buckets) {
        const rule = ipRateLimits[eventName as keyof typeof eventRateLimits];
        if (!rule || nowMs - bucket.windowStartMs >= rule.windowMs) buckets.delete(eventName);
      }
      if (buckets.size === 0) rateBuckets.delete(key);
    }
    const deletedGameIds = manager.reapOrphanedRooms(connectedPlayerIds, Date.now());
    if (deletedGameIds.length > 0) {
      log('info', 'game.orphans_reaped', { count: deletedGameIds.length, gameIds: deletedGameIds });
    }
  }, 60_000);
  cleanupTimer.unref();

  const finishRejoin = async (
    socket: Socket,
    gameId: string,
    previousPlayerId: string,
    gameState: Parameters<typeof toPlayerView>[0],
    ack: Ack<{ gameState: unknown; playerId: string; rejoinToken: string }> | undefined
  ): Promise<void> => {
    io.in(previousPlayerId).socketsLeave(gameId);
    socket.join(gameId);
    // The seat has a new credential. Have it saved before the client is given it, so a restart right after cannot leave a
    // player holding a token the database has never seen.
    await persistence?.flush(gameId);
    broadcastState(gameId, gameState);
    log('info', 'game.rejoined', { socketId: socket.id, previousId: previousPlayerId, gameId });
    reply(ack, {
      ok: true,
      data: { gameState: viewOf(gameState, socket.id), playerId: socket.id, rejoinToken: manager.getRejoinToken(gameId, socket.id) }
    });
  };

  io.on('connection', (socket) => {
    connectedPlayerIds.add(socket.id);
    // The client address is deliberately not logged. It is only used for rate limits, and nothing needs it on disk.
    log('info', 'socket.connected', { socketId: socket.id });
    socket.emit('server:ready', { message: 'connected', playerId: socket.id });

    socket.on('game:rejoin', async (payload, ack?: Ack<{ gameState: unknown; playerId: string; rejoinToken: string }>) => {
      if (!passesRateLimit(socket.id, 'game:rejoin')) {
        const message = 'Too many rejoin attempts. Please wait a moment and try again.';
        log('warn', 'game.rejoin_rate_limited', { socketId: socket.id });
        reply(ack, { ok: false, error: message });
        return;
      }
      let parsed: ReturnType<typeof rejoinGamePayloadSchema.parse>;
      try {
        parsed = rejoinGamePayloadSchema.parse(payload);
      } catch (err) {
        log('warn', 'game.rejoin_failed', { socketId: socket.id, error: logMessage(err, 'Unable to rejoin game') });
        reply(ack, { ok: false, error: 'Unable to rejoin game' });
        return;
      }
      try {
        const { gameId, previousPlayerId, rejoinToken } = parsed;
        const gameState = manager.rejoinPlayer(gameId, previousPlayerId, socket.id, rejoinToken, userIdOf(socket));
        await finishRejoin(socket, gameId, previousPlayerId, gameState, ack);
      } catch (err) {
        const reason = err instanceof RejoinRefused ? err.reason : undefined;
        log('warn', 'game.rejoin_failed', { socketId: socket.id, reason, error: logMessage(err, 'Unable to rejoin game') });
        reply(ack, { ok: false, error: 'Unable to rejoin game', ...(reason ? { reason } : {}) });
      }
    });

    // Which games being played this signed-in connection holds a seat in. Nothing for a guest.
    socket.on('game:mySeats', (_payload, ack?: Ack<{ gameIds: string[] }>) => {
      if (!passesRateLimit(socket.id, 'game:mySeats')) {
        reply(ack, { ok: false, error: 'Too many attempts. Please wait a moment and try again.' });
        return;
      }
      const userId = userIdOf(socket);
      reply(ack, { ok: true, data: { gameIds: userId ? manager.heldGamesByAccount(userId) : [] } });
    });

    socket.on('game:rejoinMine', async (payload, ack?: Ack<{ gameState: unknown; playerId: string; rejoinToken: string }>) => {
      if (!passesRateLimit(socket.id, 'game:rejoinMine')) {
        reply(ack, { ok: false, error: 'Too many rejoin attempts. Please wait a moment and try again.' });
        return;
      }
      const userId = userIdOf(socket);
      try {
        if (!userId) throw new Error('Unable to rejoin game');
        const wanted = gameIdSchema.safeParse(payload);
        const found = manager.rejoinByAccount(userId, socket.id, wanted.success ? wanted.data.gameId : undefined);
        await finishRejoin(socket, found.gameId, found.previousPlayerId, found.state, ack);
      } catch {
        // Not signed in, or no held seat: nothing to log, this is asked on every multiplayer visit.
        reply(ack, { ok: false, error: 'Unable to rejoin game', reason: 'gone' });
      }
    });

    socket.on('game:create', (payload, ack?: Ack<{ gameState: unknown; playerId: string; rejoinToken: string }>) => {
      if (!passesRateLimit(socket.id, 'game:create') || !passesIpRateLimit(socket, 'game:create')) {
        const message = 'Too many create attempts. Please wait a moment and try again.';
        log('warn', 'game.create_rate_limited', { socketId: socket.id });
        reply(ack, { ok: false, error: message });
        return;
      }
      try {
        const parsed = createGamePayloadSchema.parse(payload);
        leaveStaleSeat(socket);
        if (manager.isFull()) {
          const evicted = manager.evictIdlestRoom(connectedPlayerIds);
          if (evicted) log('info', 'game.evicted_for_room', { gameId: evicted });
        }
        const gameState = manager.createGame(socket.id, parsed, userIdOf(socket));
        socket.join(gameState.gameId);
        broadcastState(gameState.gameId, gameState);
        log('info', 'game.created', { socketId: socket.id, gameId: gameState.gameId, hostId: socket.id });
        reply(ack, {
          ok: true,
          data: { gameState: viewOf(gameState, socket.id), playerId: socket.id, rejoinToken: manager.getRejoinToken(gameState.gameId, socket.id) }
        });
      } catch (err) {
        const message = playerMessage(err, 'Unable to create game');
        log('warn', 'game.create_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:join', (payload, ack?: Ack<{ gameState: unknown; playerId: string; rejoinToken: string }>) => {
      if (!passesRateLimit(socket.id, 'game:join') || !passesIpRateLimit(socket, 'game:join')) {
        const message = 'Too many join attempts. Please wait a moment and try again.';
        log('warn', 'game.join_rate_limited', { socketId: socket.id });
        reply(ack, { ok: false, error: message });
        return;
      }
      try {
        const parsed = joinGamePayloadSchema.parse(payload);
        leaveStaleSeat(socket, parsed.gameId);
        const gameState = manager.joinGame(socket.id, parsed, userIdOf(socket));
        socket.join(gameState.gameId);
        broadcastState(gameState.gameId, gameState);
        log('info', 'game.joined', { socketId: socket.id, gameId: gameState.gameId });
        reply(ack, {
          ok: true,
          data: { gameState: viewOf(gameState, socket.id), playerId: socket.id, rejoinToken: manager.getRejoinToken(gameState.gameId, socket.id) }
        });
      } catch (err) {
        const message = playerMessage(err, 'Unable to join game');
        log('warn', 'game.join_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:listJoinable', (_payload, ack?: Ack<{ games: unknown[] }>) => {
      if (!passesRateLimit(socket.id, 'game:listJoinable')) {
        const message = 'Too many list requests. Please wait a moment and try again.';
        log('warn', 'game.list_rate_limited', { socketId: socket.id });
        reply(ack, { ok: false, error: message });
        return;
      }
      try {
        const games = manager.listJoinableGames(connectedPlayerIds);
        reply(ack, { ok: true, data: { games } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to list games');
        log('warn', 'game.list_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:lookup', (payload, ack?: Ack<{ game: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:lookup') || !passesIpRateLimit(socket, 'game:lookup')) {
        const message = 'Too many lookup attempts. Please wait a moment and try again.';
        log('warn', 'game.lookup_rate_limited', { socketId: socket.id });
        reply(ack, { ok: false, error: message });
        return;
      }
      try {
        const parsed = gameIdSchema.parse(payload);
        const game = manager.lookupJoinableGame(parsed.gameId);
        reply(ack, { ok: true, data: { game } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to lookup game');
        log('warn', 'game.lookup_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:start', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:start')) {
        const message = 'Too many start attempts. Please wait a moment and try again.';
        log('warn', 'game.start_rate_limited', { socketId: socket.id });
        reply(ack, { ok: false, error: message });
        return;
      }
      try {
        const parsed = gameIdSchema.parse(payload);
        const gameState = manager.startGame(socket.id, parsed.gameId);
        manager.clearAllReactions(gameState.gameId);
        broadcastState(gameState.gameId, gameState);
        // Read after the broadcast: it is what shows the robots' first marks.
        io.to(gameState.gameId).emit('game:reactionsUpdated', manager.getReactions(gameState.gameId));
        log('info', 'game.started', { socketId: socket.id, gameId: gameState.gameId });
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to start game');
        log('warn', 'game.start_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    // Play Again after a game has ended: any player still at the table deals the next round at once. Starting a fresh table
    // from the lobby is still the host's.
    socket.on('game:playAgain', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:playAgain')) {
        reply(ack, { ok: false, error: 'Too many start attempts. Please wait a moment and try again.' });
        return;
      }
      try {
        const parsed = gameIdSchema.parse(payload);
        const gameState = manager.playAgain(socket.id, parsed.gameId);
        manager.clearAllReactions(gameState.gameId);
        broadcastState(gameState.gameId, gameState);
        io.to(gameState.gameId).emit('game:reactionsUpdated', manager.getReactions(gameState.gameId));
        log('info', 'game.started', { socketId: socket.id, gameId: gameState.gameId, again: true });
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to play again');
        log('warn', 'game.play_again_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:playCard', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:playCard')) {
        const message = 'Too many play attempts. Please wait a moment and try again.';
        log('warn', 'game.play_rate_limited', { socketId: socket.id });
        reply(ack, { ok: false, error: message });
        return;
      }
      try {
        const parsed = playCardPayloadSchema.parse(payload);
        const before = manager.peekState(parsed.gameId);
        const gameState = manager.playCard(socket.id, parsed);
        const special = before ? specialOf(before, gameState, socket.id, parsed.pileId) : null;
        if (special) {
          io.to(gameState.gameId).emit('game:specialPlay', { pileId: special.pileId, playerId: socket.id, lifeline: special.lifeline });
        }
        broadcastState(gameState.gameId, gameState);
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to play card');
        log('warn', 'game.play_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    // Joining a game that is already being played: the host makes a single-use invitation, a person asks to join with it, and the
    // host lets them in or not. Nothing is taken from the game until the host says yes.
    socket.on('game:createInvite', (payload, ack?: Ack<{ token: string; expiresAtMs: number }>) => {
      if (!passesRateLimit(socket.id, 'game:createInvite')) {
        reply(ack, { ok: false, error: 'Too many attempts. Please wait a moment and try again.' });
        return;
      }
      try {
        const parsed = gameIdSchema.parse(payload);
        reply(ack, { ok: true, data: manager.createInvite(socket.id, parsed.gameId) });
      } catch (err) {
        const message = playerMessage(err, 'Unable to make an invitation');
        log('warn', 'game.invite_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:requestJoin', (payload, ack?: Ack<{ requestId: string }>) => {
      if (!passesRateLimit(socket.id, 'game:requestJoin') || !passesIpRateLimit(socket, 'game:requestJoin')) {
        reply(ack, { ok: false, error: 'Too many attempts. Please wait a moment and try again.' });
        return;
      }
      try {
        const parsed = requestJoinPayloadSchema.parse(payload);
        const request = manager.requestJoin(socket.id, parsed, userIdOf(socket));
        const hostId = manager.peekState(parsed.gameId)?.hostId;
        if (hostId) io.to(hostId).emit('game:joinRequest', { requestId: request.requestId, playerName: request.playerName } satisfies JoinRequestEvent);
        // A host who does not answer must not leave the person waiting for ever.
        const timer = setTimeout(() => {
          reconnectionTimers.delete(timer);
          const lapsed = manager.dropJoinRequest(parsed.gameId, request.requestId);
          if (!lapsed) return;
          io.to(request.socketId).emit('game:joinResolved', { approved: false, reason: 'The host did not answer in time.' } satisfies JoinResolvedEvent);
          const currentHost = manager.peekState(parsed.gameId)?.hostId;
          if (currentHost) io.to(currentHost).emit('game:joinRequestCancelled', { requestId: request.requestId });
        }, timing.joinRequestTtlMs ?? JOIN_REQUEST_TTL_MS);
        timer.unref();
        reconnectionTimers.add(timer);
        log('info', 'game.join_requested', { socketId: socket.id, gameId: parsed.gameId });
        reply(ack, { ok: true, data: { requestId: request.requestId } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to ask to join');
        log('warn', 'game.request_join_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:resolveJoin', async (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:resolveJoin')) {
        reply(ack, { ok: false, error: 'Too many attempts. Please wait a moment and try again.' });
        return;
      }
      let parsed: ReturnType<typeof resolveJoinPayloadSchema.parse> | undefined;
      let waiting: { socketId: string } | undefined;
      try {
        parsed = resolveJoinPayloadSchema.parse(payload);
        const gameIdOfRequest = parsed.gameId;
        waiting = manager.pendingJoinRequests(gameIdOfRequest).find((r) => r.requestId === parsed!.requestId);
        const result = manager.resolveJoin(socket.id, parsed);
        if (!result.state || !result.playerId) {
          io.to(result.request.socketId).emit('game:joinResolved', { approved: false, reason: 'The host said no.' } satisfies JoinResolvedEvent);
          reply(ack, { ok: true, data: { gameState: viewOf(manager.peekState(parsed.gameId)!, socket.id) } });
          return;
        }
        io.in(result.playerId).socketsJoin(parsed.gameId);
        // The new seat has a credential: have it saved before the person is given it.
        await persistence?.flush(parsed.gameId);
        io.to(result.playerId).emit('game:joinResolved', {
          approved: true,
          gameState: viewOf(result.state, result.playerId),
          playerId: result.playerId,
          rejoinToken: manager.getRejoinToken(parsed.gameId, result.playerId)
        } satisfies JoinResolvedEvent);
        broadcastState(parsed.gameId, result.state);
        log('info', 'game.player_admitted', { gameId: parsed.gameId, socketId: result.playerId });
        reply(ack, { ok: true, data: { gameState: viewOf(result.state, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to answer the request');
        log('warn', 'game.resolve_join_failed', { socketId: socket.id, error: logMessage(err, message) });
        // When the request is gone as a result, the person waiting is told why instead of waiting for ever.
        if (parsed && waiting) {
          const stillWaiting = manager.pendingJoinRequests(parsed.gameId).some((r) => r.requestId === parsed!.requestId);
          if (!stillWaiting) io.to(waiting.socketId).emit('game:joinResolved', { approved: false, reason: message } satisfies JoinResolvedEvent);
        }
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:addRobot', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:addRobot')) {
        reply(ack, { ok: false, error: 'Too many attempts. Please wait a moment and try again.' });
        return;
      }
      try {
        const parsed = gameIdSchema.parse(payload);
        const gameState = manager.addRobot(socket.id, parsed.gameId);
        broadcastState(gameState.gameId, gameState);
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to add a robot');
        log('warn', 'game.add_robot_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:removeRobot', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:removeRobot')) {
        reply(ack, { ok: false, error: 'Too many attempts. Please wait a moment and try again.' });
        return;
      }
      try {
        const parsed = removeRobotPayloadSchema.parse(payload);
        const gameState = manager.removeRobot(socket.id, parsed);
        broadcastState(gameState.gameId, gameState);
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to remove the robot');
        log('warn', 'game.remove_robot_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    // Tells everyone in the room that a cheat was used. Never says what the cheat found.
    const announceCheat = (gameId: string, kind: CheatUsedEvent['kind']): void => announceCheatBy(gameId, socket.id, kind);

    socket.on('game:skip', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:skip')) {
        reply(ack, { ok: false, error: 'Too many attempts. Please wait a moment and try again.' });
        return;
      }
      try {
        const parsed = skipPayloadSchema.parse(payload);
        const gameState = manager.skip(socket.id, parsed);
        announceCheat(gameState.gameId, 'skip');
        broadcastState(gameState.gameId, gameState);
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to skip');
        log('warn', 'game.skip_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    // A hint is for the asker alone: nothing is sent to the others, and nothing about the draw pile or other hands is used.
    socket.on('game:hint', (payload, ack?: Ack<{ action: unknown; headline?: string; reasons?: string[] }>) => {
      if (!passesRateLimit(socket.id, 'game:hint')) {
        reply(ack, { ok: false, error: 'Too many attempts. Please wait a moment and try again.' });
        return;
      }
      try {
        const parsed = skipPayloadSchema.parse(payload);
        reply(ack, { ok: true, data: manager.hintAdvice(socket.id, parsed) });
      } catch (err) {
        const message = playerMessage(err, 'Unable to give a hint');
        log('warn', 'game.hint_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    // Auto-mark is a player setting: the choice is not announced. Marks at levels left out go out now; new ones go out with the next state broadcast.
    socket.on('game:setAutoMark', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:setAutoMark')) {
        reply(ack, { ok: false, error: 'Too many attempts. Please wait a moment and try again.' });
        return;
      }
      try {
        const parsed = setAutoMarkPayloadSchema.parse(payload);
        const gameState = manager.setAutoMark(socket.id, parsed.gameId, parsed.levels);
        // Marks at levels left out, or all of them when none are chosen, go now rather than at the next play.
        applyReactionSync(gameState.gameId);
        broadcastState(gameState.gameId, gameState);
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to change auto-mark');
        log('warn', 'game.set_auto_mark_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:trade', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:trade')) {
        reply(ack, { ok: false, error: 'Too many attempts. Please wait a moment and try again.' });
        return;
      }
      try {
        const parsed = tradePayloadSchema.parse(payload);
        const gameState = manager.trade(socket.id, parsed);
        announceCheat(gameState.gameId, 'trade');
        broadcastState(gameState.gameId, gameState);
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to trade');
        log('warn', 'game.trade_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:endTurn', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:endTurn')) {
        const message = 'Too many end-turn attempts. Slow down!';
        log('warn', 'game.end_turn_rate_limited', { socketId: socket.id });
        reply(ack, { ok: false, error: message });
        return;
      }
      try {
        const parsed = gameIdSchema.parse(payload);
        const gameState = manager.endTurn(socket.id, parsed.gameId);
        broadcastState(gameState.gameId, gameState);
        io.to(gameState.gameId).emit('game:reactionsUpdated', manager.getReactions(gameState.gameId));
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to end turn');
        log('warn', 'game.end_turn_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:undoPlay', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:undoPlay')) {
        reply(ack, { ok: false, error: 'Too many undo attempts. Slow down!' });
        return;
      }
      try {
        const parsed = gameIdSchema.parse(payload);
        const gameState = manager.undoLastPlay(socket.id, parsed.gameId);
        broadcastState(gameState.gameId, gameState);
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to undo');
        log('warn', 'game.undo_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:endGame', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:endGame')) {
        const message = 'Too many end-game requests. Slow down!';
        log('warn', 'game.end_game_rate_limited', { socketId: socket.id });
        reply(ack, { ok: false, error: message });
        return;
      }
      try {
        const parsed = gameIdSchema.parse(payload);
        const gameState = manager.endGame(socket.id, parsed.gameId);
        broadcastState(gameState.gameId, gameState);
        log('info', 'game.ended', { socketId: socket.id, gameId: gameState.gameId });
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to end game');
        log('warn', 'game.end_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:updateSettings', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:updateSettings')) {
        const message = 'Too many settings updates. Slow down!';
        log('warn', 'game.update_settings_rate_limited', { socketId: socket.id });
        reply(ack, { ok: false, error: message });
        return;
      }
      try {
        const parsed = updateSettingsPayloadSchema.parse(payload);
        const gameState = manager.updateSettings(socket.id, parsed);
        broadcastState(gameState.gameId, gameState);
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to update settings');
        log('warn', 'game.update_settings_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:kickPlayer', (payload, ack?: Ack<{ gameState: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:kickPlayer')) {
        reply(ack, { ok: false, error: 'Too many kick attempts. Slow down!' });
        return;
      }
      try {
        const parsed = kickPlayerPayloadSchema.parse(payload);
        const gameState = manager.kickPlayer(socket.id, parsed);
        // Notify the kicked player
        io.to(parsed.targetPlayerId).emit('game:kicked', { gameId: parsed.gameId });
        // Force the kicked player's socket to leave the room
        const kickedSocket = io.sockets.sockets.get(parsed.targetPlayerId);
        if (kickedSocket) {
          kickedSocket.leave(parsed.gameId);
        }
        // Broadcast updated state to remaining players
        broadcastState(gameState.gameId, gameState);
        log('info', 'game.player_kicked', { socketId: socket.id, gameId: parsed.gameId, kickedPlayerId: parsed.targetPlayerId });
        reply(ack, { ok: true, data: { gameState: viewOf(gameState, socket.id) } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to kick player');
        log('warn', 'game.kick_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:leave', (payload, ack?: Ack<{ gameState: unknown | null }>) => {
      if (!passesRateLimit(socket.id, 'game:leave')) {
        const message = 'Too many leave requests. Please wait a moment and try again.';
        log('warn', 'game.leave_rate_limited', { socketId: socket.id });
        reply(ack, { ok: false, error: message });
        return;
      }
      try {
        const parsed = gameIdSchema.parse(payload);
        manager.clearPlayerReactions(parsed.gameId, socket.id);
        const gameState = manager.leaveGame(socket.id, parsed.gameId);
        socket.leave(parsed.gameId);
        if (gameState) {
          broadcastState(parsed.gameId, gameState);
          io.to(parsed.gameId).emit('game:reactionsUpdated', manager.getReactions(parsed.gameId));
        }
        log('info', 'game.left', { socketId: socket.id, gameId: parsed.gameId });
        reply(ack, { ok: true, data: { gameState: gameState ? viewOf(gameState, socket.id) : null } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to leave game');
        log('warn', 'game.leave_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:setReaction', (payload, ack?: Ack<Record<string, never>>) => {
      if (!passesRateLimit(socket.id, 'game:setReaction')) {
        reply(ack, { ok: false, error: 'Too many reactions. Slow down!' });
        return;
      }
      try {
        const parsed = setReactionPayloadSchema.parse(payload);
        const before = manager.getReactions(parsed.gameId)[socket.id]?.[parsed.pileId];
        manager.setReaction(parsed.gameId, socket.id, parsed.pileId, parsed.reactionType);
        const reactions = manager.getReactions(parsed.gameId);
        io.to(parsed.gameId).emit('game:reactionsUpdated', reactions);
        if (parsed.reactionType === 'really_love' && before !== 'really_love') {
          manager.noteReallyLoveAnnounced(parsed.gameId, socket.id, parsed.pileId);
          announceReallyLove(parsed.gameId, socket.id, parsed.pileId);
        }
        reply(ack, { ok: true, data: {} });
      } catch (err) {
        const message = playerMessage(err, 'Unable to set reaction');
        log('warn', 'game.set_reaction_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('game:cardLookup', (payload, ack?: Ack<{ result?: unknown }>) => {
      if (!passesRateLimit(socket.id, 'game:cardLookup')) {
        reply(ack, { ok: false, error: 'Too many lookups. Slow down!' });
        return;
      }
      try {
        const parsed = cardLookupPayloadSchema.parse(payload);
        const kind = parsed.kind ?? 'lookup';
        const { status, playerName, holderName } = manager.lookupCardStatus(parsed.gameId, socket.id, parsed.cardValue, kind);
        const result = { cardValue: parsed.cardValue, status, playerName, ...(holderName ? { holderName } : {}) };
        // Not the card or what it turned out to be: that is hidden-hand information, and nothing needs it on disk.
        log('info', 'game.card_lookup', { socketId: socket.id, gameId: parsed.gameId, secret: parsed.secret === true, kind });
        // Only the asker sees what was found. The others are told that a lookup happened.
        // The Nas check tells nobody: it is keyed off the name, and the others are not told it was used. A card outside the game
        // used nothing, so nobody is told about it either. Every other check is announced.
        if (kind !== 'nas' && status !== 'out-of-range') announceCheat(parsed.gameId, kind);
        reply(ack, { ok: true, data: { result } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to look up card');
        log('warn', 'game.card_lookup_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    // The full Monty: where every card from 1 to 100 is, for this player only. The others are told a cheat was used, and nothing more.
    socket.on('game:fullMonty', (payload, ack?: Ack<{ cells: MontyCell[] }>) => {
      if (!passesRateLimit(socket.id, 'game:fullMonty')) {
        reply(ack, { ok: false, error: 'Too many lookups. Slow down!' });
        return;
      }
      try {
        const parsed = fullMontyPayloadSchema.parse(payload);
        const cells = manager.fullMonty(parsed.gameId, socket.id);
        log('info', 'game.full_monty', { socketId: socket.id, gameId: parsed.gameId });
        announceCheat(parsed.gameId, 'monty');
        reply(ack, { ok: true, data: { cells } });
      } catch (err) {
        const message = playerMessage(err, 'Unable to use the full Monty');
        log('warn', 'game.full_monty_failed', { socketId: socket.id, error: logMessage(err, message) });
        reply(ack, { ok: false, error: message });
      }
    });

    socket.on('disconnect', () => {
      connectedPlayerIds.delete(socket.id);
      rateBuckets.delete(socket.id);
      // A person who was waiting to be let in and went away is no longer asking.
      for (const { gameId, request } of manager.dropJoinRequestsOf(socket.id)) {
        const host = manager.peekState(gameId)?.hostId;
        if (host) io.to(host).emit('game:joinRequestCancelled', { requestId: request.requestId });
      }
      for (const gameId of manager.markDisconnected(socket.id)) {
        rebroadcastLater(gameId, timing.noticeMs ?? 10_000);
        rebroadcastLater(gameId, timing.kickMs ?? 90_000);
        abandonLater(gameId);
      }
      const updates = manager.removeDisconnectedPlayer(socket.id);
      for (const update of updates) {
        if (update.gameState) {
          broadcastState(update.gameId, update.gameState);
        }
      }
      log('info', 'socket.disconnected', { socketId: socket.id });
    });
  });

  const stop = async (): Promise<void> => {
    stopped = true;
    clearInterval(cleanupTimer);
    // Before the wait below: robots do nothing more, and nothing new is planned. The next server plans the step again from the saved game.
    for (const timer of robotTimers) clearTimeout(timer);
    tableRobot?.stop();
    await persistence?.stop();
    for (const timer of reconnectionTimers) clearTimeout(timer);
    await lastTen.stop();
    await playStats.stop();
    await auth.stop();
    await new Promise<void>((resolve, reject) => {
      io.close(() => {
        httpServer.close((err) => (err ? reject(err) : resolve()));
      });
    });
  };

  return { app, io, httpServer, config, auth, manager, start: () => httpServer.listen(config.port), stop };
}

if (process.env.NODE_ENV !== 'test') {
  const server = createRealtimeServer();
  server.start();
  // Not awaited: the game accepts players while the database connects.
  void server.auth.start();
  log('info', 'server.started', { port: server.config.port, nodeEnv: server.config.nodeEnv, allowedOrigins: server.config.allowedOrigins });

  let shuttingDown = false;
  const shutdown = (signal: string, exitCode = 0): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    log('info', 'server.stopping', { signal });
    void server.stop()
      .then(() => {
        log('info', 'server.stopped', { signal });
        process.exit(exitCode);
      })
      .catch((err) => {
        log('error', 'server.stop_failed', { signal, error: logMessage(err, 'Failed to stop server') });
        process.exit(1);
      });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM', 0));
  process.on('SIGINT', () => shutdown('SIGINT', 0));
  process.on('unhandledRejection', (reason) => {
    log('error', 'process.unhandled_rejection', {
      reason: logMessage(reason, String(reason))
    });
  });
  process.on('uncaughtException', (error) => {
    log('error', 'process.uncaught_exception', { error: logMessage(error, 'Unknown uncaught exception') });
    shutdown('uncaughtException', 1);
  });
}
