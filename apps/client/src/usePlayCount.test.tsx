import { normalSolitaireSettings, type GameState } from '@upndown/shared-types';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newGuidedGame, newSolitaireGame } from './solitaire-games.js';
import { usePlayCount } from './usePlayCount.js';

type Props = Parameters<typeof usePlayCount>[0];
const fresh = newSolitaireGame(normalSolitaireSettings);
const after = (cards: number, gamePhase: GameState['gamePhase'] = 'playing', from = fresh): GameState => {
  const state = structuredClone(from);
  state.statistics.players['solo-player']!.cardsPlayed = cards;
  return { ...state, gamePhase };
};

describe('usePlayCount', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => { fetchMock = vi.fn(async () => new Response(null, { status: 204 })); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => vi.unstubAllGlobals());
  const said = () => fetchMock.mock.calls.map(([url, init]) => { expect(url).toBe('/api/play-count'); return JSON.parse((init as RequestInit).body as string); });
  const play = (first: Partial<Props> = {}) => {
    const base: Props = { on: true, active: true, state: fresh, runId: 'a', ...first };
    const { rerender } = renderHook((p: Props) => usePlayCount(p), { initialProps: base });
    return (next: Partial<Props>) => rerender({ ...base, ...next });
  };

  it('says a game started at its first card and how it ended, once each, and nothing more', () => {
    const next = play();
    expect(said()).toEqual([]);
    next({ state: after(1) });
    next({ state: after(0) });
    next({ state: after(2) });
    next({ state: after(98, 'won') });
    next({ state: after(98, 'won') });
    expect(said()).toEqual([{ kind: 'solitaire', event: 'start', level: 'normal' }, { kind: 'solitaire', event: 'won', level: 'normal' }]);
  });

  it('does not count a saved game as started again, or one already finished', () => {
    const next = play({ state: after(20) });
    next({ state: after(21) });
    next({ state: after(30, 'lost') });
    expect(said().map((c) => c.event)).toEqual(['lost']);
    next({ runId: 'b', state: after(50, 'lost') });
    expect(said()).toHaveLength(1);
  });

  it('names the Daily Deal and the guided game, and settings of the player\'s own', () => {
    const next = play({ runId: 'daily-2026-12-25' });
    next({ runId: 'daily-2026-12-25', state: after(1) });
    next({ runId: 'guided-1', state: newGuidedGame() });
    next({ runId: 'guided-1', state: after(1, 'playing', newGuidedGame()) });
    expect(said()).toEqual([{ kind: 'daily', event: 'start', level: 'normal' }, { kind: 'guided', event: 'start', level: 'custom' }]);
  });

  it('waits until it is known that the site counts, and is silent where it does not or no game is on', () => {
    const next = play({ on: false });
    next({ on: false, state: after(1) });
    next({ active: false, state: after(1) });
    expect(said()).toEqual([]);
    const other = play({ on: false });
    other({ on: false, state: after(1) });
    other({ on: true, state: after(1) });
    expect(said()).toHaveLength(1);
  });

  it('never troubles the game when the server cannot be reached', () => {
    fetchMock.mockImplementation(() => { throw new Error('offline'); });
    const next = play();
    expect(() => next({ state: after(1) })).not.toThrow();
  });
});
