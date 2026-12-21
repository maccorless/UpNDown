import type { AddressInfo } from 'node:net';
import { defaultMultiplayerSettings, type GameState, type ReactionNoticeEvent } from '@upndown/shared-types';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRealtimeServer } from '../src/index.js';

type Ack = { ok: boolean; data?: { gameState?: GameState }; error?: string };

// A really love is announced to the whole table when a person sets it. Likes and loves are not announced.
describe('reaction notices over sockets', () => {
  let server: ReturnType<typeof createRealtimeServer>;
  let url = '';
  const sockets: Socket[] = [];
  beforeEach(async () => {
    server = createRealtimeServer(0);
    await new Promise<void>((resolve) => server.httpServer.listen(0, () => resolve()));
    url = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    sockets.splice(0).forEach((x) => x.close());
    await server.stop().catch(() => undefined);
  });
  const open = (): Promise<Socket> => new Promise((resolve, reject) => {
    const socket = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(socket);
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
  const ask = (socket: Socket, event: string, payload: unknown): Promise<Ack> => new Promise((resolve) => { socket.emit(event, payload, resolve); });
  const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 60); });
  const heard = (socket: Socket): ReactionNoticeEvent[] => {
    const seen: ReactionNoticeEvent[] = [];
    socket.on('game:reactionNotice', (event: ReactionNoticeEvent) => seen.push(event));
    return seen;
  };

  async function started() {
    const [host, guest] = [await open(), await open()];
    const created = await ask(host, 'game:create', { playerName: 'Ken', isSolitaire: false, settings: { ...defaultMultiplayerSettings, cheatLimits: { lookup: 'off', skip: 'off', trade: 'off', hint: 'off', nas: 'off', monty: 'off' } } });
    const gameId = created.data!.gameState!.gameId;
    await ask(guest, 'game:join', { gameId, playerName: 'Ann' });
    const start = await ask(host, 'game:start', { gameId });
    const state = start.data!.gameState!;
    const onTurn = state.players[state.currentPlayerIndex]!.id;
    const offTurn = host.id === onTurn ? guest : host;
    const offTurnName = offTurn === host ? 'Ken' : 'Ann';
    return { host, guest, gameId, offTurn, offTurnName, heardByHost: heard(host), heardByGuest: heard(guest) };
  }

  it('tells the whole table by name and pile when a person sets a really love', async () => {
    const { offTurn, offTurnName, gameId, heardByHost, heardByGuest } = await started();
    const ack = await ask(offTurn, 'game:setReaction', { gameId, pileId: 2, reactionType: 'really_love' });
    expect(ack.ok).toBe(true);
    await settle();
    const expected = { playerId: offTurn.id, playerName: offTurnName, pileId: 2 };
    expect(heardByHost).toEqual([expected]);
    expect(heardByGuest).toEqual([expected]);
  });

  it('does not announce a like or a love', async () => {
    const { offTurn, gameId, heardByHost } = await started();
    await ask(offTurn, 'game:setReaction', { gameId, pileId: 0, reactionType: 'like' });
    await ask(offTurn, 'game:setReaction', { gameId, pileId: 1, reactionType: 'love' });
    await settle();
    expect(heardByHost).toEqual([]);
  });

  it('announces a really love once, not again when the same one is sent twice', async () => {
    const { offTurn, gameId, heardByHost } = await started();
    await ask(offTurn, 'game:setReaction', { gameId, pileId: 3, reactionType: 'really_love' });
    await ask(offTurn, 'game:setReaction', { gameId, pileId: 3, reactionType: 'really_love' });
    await settle();
    expect(heardByHost).toHaveLength(1);
  });
});
