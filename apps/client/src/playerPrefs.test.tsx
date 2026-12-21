import { renderHook } from '@testing-library/react';
import { act } from 'react';
import { buildDeck, createStartedGameState } from '@upndown/engine';
import { defaultMultiplayerSettings, defaultSolitaireSettings, type GameState, type ReactionType } from '@upndown/shared-types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAutoMarkSync, usePlayerPrefs } from './playerPrefs.js';

afterEach(() => window.localStorage.clear());

describe('usePlayerPrefs', () => {
  it('starts with arrows on and no auto-mark levels, and remembers a change on this device', () => {
    const first = renderHook(() => usePlayerPrefs());
    expect(first.result.current).toMatchObject({ showArrows: true, autoMarks: [] });
    act(() => { first.result.current.changeShowArrows(false); first.result.current.changeAutoMarks(['really_love', 'like']); });
    const second = renderHook(() => usePlayerPrefs());
    // Kept in the fixed order, whatever order they were chosen in.
    expect(second.result.current).toMatchObject({ showArrows: false, autoMarks: ['like', 'really_love'] });
  });

  it('starts with patterns on the piles, marks the page with them, and remembers turning them off', () => {
    const first = renderHook(() => usePlayerPrefs());
    expect(first.result.current.pilePatterns).toBe(true);
    expect(document.documentElement.classList.contains('pile-patterns')).toBe(true);
    act(() => first.result.current.changePilePatterns(false));
    expect(document.documentElement.classList.contains('pile-patterns')).toBe(false);
    expect(renderHook(() => usePlayerPrefs()).result.current.pilePatterns).toBe(false);
  });

  it('keeps a player who had the old single auto-mark switch on at all three levels', () => {
    window.localStorage.setItem('upndown.autoMark.v1', 'true');
    expect(renderHook(() => usePlayerPrefs()).result.current.autoMarks).toEqual(['like', 'love', 'really_love']);
  });

  it('ignores damaged stored levels rather than trusting them', () => {
    window.localStorage.setItem('upndown.autoMarks.v1', '["love","bogus",7,"love"]');
    expect(renderHook(() => usePlayerPrefs()).result.current.autoMarks).toEqual(['love']);
  });
});

const table = (seatLevels: ReactionType[], over: Partial<GameState> = {}): GameState => {
  const s = createStartedGameState({ gameId: 'ABC123', hostId: 'p1', players: [{ id: 'p1', name: 'Ann' }, { id: 'p2', name: 'Bob' }], settings: defaultMultiplayerSettings, isSolitaire: false, deck: buildDeck(defaultMultiplayerSettings) });
  return { ...s, players: s.players.map((p) => (p.id === 'p2' ? { ...p, autoMarks: seatLevels } : p)), ...over };
};

describe('useAutoMarkSync', () => {
  const run = (args: { autoMarks: ReactionType[]; state: GameState | null; connected?: boolean }) => {
    const send = vi.fn(async () => true);
    const hook = renderHook((props) => useAutoMarkSync({ playerId: 'p2', connected: true, send, ...props }), { initialProps: args });
    return { send, hook, rerender: hook.rerender };
  };

  it('tells the server the levels when they differ from the seat, during a game at a table', () => {
    const { send } = run({ autoMarks: ['really_love'], state: table([]) });
    expect(send).toHaveBeenCalledWith('ABC123', ['really_love']);
  });

  it('tells the server to clear them when none are chosen', () => {
    const { send } = run({ autoMarks: [], state: table(['like']) });
    expect(send).toHaveBeenCalledWith('ABC123', []);
  });

  it('sends nothing when the seat already has the same levels', () => {
    expect(run({ autoMarks: ['love', 'like'], state: table(['like', 'love']) }).send).not.toHaveBeenCalled();
    expect(run({ autoMarks: [], state: table([]) }).send).not.toHaveBeenCalled();
  });

  it('sends nothing outside a game at a table, or while disconnected', () => {
    expect(run({ autoMarks: ['like'], state: table([], { gamePhase: 'lobby' }) }).send).not.toHaveBeenCalled();
    expect(run({ autoMarks: ['like'], state: table([]), connected: false }).send).not.toHaveBeenCalled();
    const solo = { ...createStartedGameState({ gameId: 'SOLO01', hostId: 'p2', players: [{ id: 'p2', name: 'Bob' }], settings: defaultSolitaireSettings, isSolitaire: true, deck: buildDeck(defaultSolitaireSettings) }) };
    expect(run({ autoMarks: ['like'], state: solo }).send).not.toHaveBeenCalled();
  });

  it('sends again when the game moves and the seat still disagrees, but not twice for the same move', () => {
    const { send, rerender } = run({ autoMarks: ['like'], state: table([]) });
    rerender({ autoMarks: ['like'], state: table([]) });
    expect(send).toHaveBeenCalledTimes(1);
    rerender({ autoMarks: ['like'], state: { ...table([]), statistics: { ...table([]).statistics, turns: 5 } } });
    expect(send).toHaveBeenCalledTimes(2);
  });
});
