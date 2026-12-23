import type { AddressInfo } from 'node:net';
import { defaultMultiplayerSettings } from '@upndown/shared-types';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRealtimeServer } from '../src/index.js';

// What a player reads, and what the log keeps, when a message does not pass its schema. It used to be zod's whole list of errors as JSON: a 16 KB
// message from anyone could make a reply, and a log line, of 1.9 MB.
describe('a message that fails its check', () => {
  let stop: () => Promise<void>;
  let socket: Socket;
  const lines: string[] = [];
  beforeEach(async () => {
    process.env.ALLOWED_ORIGINS = 'http://localhost:5173';
    lines.length = 0;
    vi.spyOn(console, 'warn').mockImplementation((line: string) => { lines.push(line); });
    const server = createRealtimeServer(0, undefined, { robotDelayMs: 1, tableRobot: null });
    server.start();
    await new Promise<void>((resolve) => { if (server.httpServer.listening) resolve(); else server.httpServer.once('listening', () => resolve()); });
    socket = connect(`http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`, { transports: ['websocket'], forceNew: true });
    await new Promise<void>((resolve) => { socket.once('connect', () => resolve()); });
    // What starting up warns about (UpNDown Daily without its key) is not what these tests are about.
    lines.length = 0;
    stop = async () => { socket.disconnect(); await server.stop().catch(() => undefined); };
  });
  afterEach(async () => { await stop(); vi.restoreAllMocks(); });
  const errorOf = (event: string, payload: unknown) => new Promise<string>((resolve) => { socket.emit(event, payload, (r: { error?: string }) => resolve(r.error ?? 'no error')); });

  it('gives the player one short plain sentence, whichever message it is', async () => {
    const events = ['create', 'join', 'rejoin', 'lookup', 'start', 'playCard', 'createInvite', 'requestJoin', 'resolveJoin', 'addRobot', 'removeRobot', 'skip', 'hint', 'setAutoMark', 'trade',
      'endTurn', 'undoPlay', 'endGame', 'updateSettings', 'leave', 'kickPlayer', 'setReaction', 'cardLookup', 'fullMonty', 'playAgain'];
    for (const event of events) {
      for (const payload of [{ gameId: 'AB-123' }, null]) {
        const error = await errorOf(`game:${event}`, payload);
        expect(error, event).toMatch(/^[A-Z][^{}[\]"\n]{5,150}$/);
        expect(error, event).not.toMatch(/undefined|expected|regex|pattern/i);
      }
    }
    for (const line of lines) expect(line.length).toBeLessThan(1_000);
  });

  it('says what is wrong where the player can put it right', async () => {
    expect(await errorOf('game:join', { gameId: 'AB-123', playerName: 'Ann' })).toBe('That game ID is not valid. A game ID has 6 letters or numbers.');
    expect(await errorOf('game:join', { gameId: 'ABC123', playerName: '\u202e' })).toBe('That name cannot be used. A name has 1 to 32 characters.');
    const settings = { ...defaultMultiplayerSettings, minCardValue: 90 };
    expect(await errorOf('game:create', { playerName: 'Ann', settings, isSolitaire: false })).toBe('These settings cannot be used. Check the cards, the hand size and the number of players.');
    // A refusal by the game itself is told as before.
    expect(await errorOf('game:start', { gameId: 'ABC123' })).toContain('This game is not available');
  });

  it('answers and logs a message of 16 KB full of errors in a few words', async () => {
    const error = await errorOf('game:setAutoMark', { gameId: 'ABC123', levels: Array(8_000).fill(0) });
    expect(error).toBe('Unable to change auto-mark');
    await errorOf('game:updateSettings', { gameId: 'AB-123', settings: { minCardValue: 'x' } });
    await expect.poll(() => lines.length).toBe(2);
    for (const line of lines) expect(line.length).toBeLessThan(1_000);
    // The log still says what was wrong: the first few errors, and how many more there were.
    expect(lines[1]).toContain('gameId');
    expect(lines[1]).toMatch(/and \d+ more/);
  });
});
