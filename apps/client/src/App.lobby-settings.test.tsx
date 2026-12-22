import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState } from '@upndown/shared-types';

import { App } from './App.js';

type Ack = (response: { ok: boolean; data?: unknown; error?: string; gone?: boolean }) => void;
type Listener = (...args: unknown[]) => void;

const mock = vi.hoisted(() => {
  const handlers: Record<string, Set<Listener>> = {};
  const state = {
    connected: false,
    id: 'socket-1',
    onEmit: (_event: string, _payload: unknown, ack?: Ack): void => { ack?.({ ok: false, error: 'unhandled' }); }
  };
  const socket = {
    get connected() { return state.connected; },
    get id() { return state.id; },
    on(event: string, cb: Listener) { (handlers[event] ??= new Set()).add(cb); return socket; },
    off(event: string, cb: Listener) { handlers[event]?.delete(cb); return socket; },
    connect() { state.connected = true; handlers.connect?.forEach((cb) => cb()); return socket; },
    disconnect() { state.connected = false; return socket; },
    emit(event: string, payload: unknown, ack?: Ack) { state.onEmit(event, payload, ack); return socket; }
  };
  const serverEmit = (event: string, ...args: unknown[]): void => { handlers[event]?.forEach((cb) => cb(...args)); };
  return { socket, state, serverEmit };
});

vi.mock('socket.io-client', () => ({ io: () => mock.socket }));

const settings = {
  minCardValue: 2, maxCardValue: 99, handSize: 7, minPlayers: 2, maxPlayers: 6, minCardsPerTurn: 2,
  autoRefillHand: false, allowUndo: false, privateGame: false, allowCardLookup: false
};

const lobby = (tableSettings: object = settings): GameState => ({
  gameId: 'ABC123', hostId: 'socket-1', players: [{ id: 'socket-1', name: 'Alex', hand: [], isHost: true }],
  foundationPiles: [], drawPile: [], currentPlayerIndex: 0, gamePhase: 'lobby', cardsPlayedThisTurn: 0,
  statistics: { turns: 0, startedAtMs: null, endedAtMs: null, players: {} }, settings: tableSettings as GameState['settings'], isSolitaire: false
});
const remembered = (): number => (JSON.parse(window.localStorage.getItem('upndown.settings.v1') ?? '{}') as { multiplayer?: { wildCards?: number } }).multiplayer?.wildCards ?? 0;

// Hosts a table, then picks three wild cards in the waiting room and saves.
async function saveThreeWildCards(accept: boolean) {
  mock.state.onEmit = (event, payload, ack) => {
    if (event === 'game:create') ack?.({ ok: true, data: { gameState: lobby(), playerId: 'socket-1', rejoinToken: 'tok' } });
    else if (event === 'game:listJoinable') ack?.({ ok: true, data: { games: [] } });
    else if (event === 'game:updateSettings' && accept) ack?.({ ok: true, data: { gameState: lobby((payload as { settings: object }).settings) } });
    else ack?.({ ok: false, error: 'Refused' });
  };
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByTestId('mode-multiplayer'));
  await user.type(screen.getByLabelText('Player Name'), 'Alex');
  await user.click(screen.getByTestId('flow-host'));
  await screen.findByTestId('start-game');
  await user.click(screen.getByTestId('open-settings'));
  await user.click(document.querySelector<HTMLInputElement>('input[name="settings-wild"][value="3"]')!);
  await user.click(screen.getByRole('button', { name: 'Save game rules' }));
}

describe('App: rules changed in the waiting room', () => {
  beforeEach(() => {
    mock.socket.disconnect();
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  // They used to last for that table only, so a host who chose wild cards there played the next table without any.
  it('are remembered for the next table', async () => {
    await saveThreeWildCards(true);
    await waitFor(() => expect(remembered()).toBe(3));
  });

  it('are not remembered when the server refuses them', async () => {
    await saveThreeWildCards(false);
    expect(await screen.findByText('Refused')).toBeTruthy();
    expect(remembered()).toBe(0);
  });
});
