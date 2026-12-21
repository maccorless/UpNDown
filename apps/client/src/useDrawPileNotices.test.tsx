import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { GameState } from '@upndown/shared-types';

import { useDrawPileNotices } from './useDrawPileNotices.js';

function game(left: number, runId = 'run-1', gamePhase: GameState['gamePhase'] = 'playing'): GameState {
  return {
    gameId: 'ABC123',
    runId,
    drawPile: Array.from({ length: left }, (_, i) => ({ id: `d${i}`, value: 0 })),
    gamePhase,
    statistics: { turns: 1, startedAtMs: 1, endedAtMs: null, players: {} }
  } as unknown as GameState;
}

function watch(first: GameState | null) {
  const show = vi.fn();
  const hook = renderHook(({ state }) => useDrawPileNotices(state, show), { initialProps: { state: first } });
  return { show, next: (state: GameState | null) => hook.rerender({ state }) };
}

describe('draw pile notices', () => {
  it('says 10 left once when the pile goes from 11 to 10, and empty once when it reaches 0', () => {
    const { show, next } = watch(game(12));
    next(game(11));
    expect(show).not.toHaveBeenCalled();
    next(game(10));
    expect(show).toHaveBeenLastCalledWith('10 cards left in the draw pile');
    next(game(9));
    next(game(1));
    next(game(0));
    expect(show).toHaveBeenLastCalledWith('Draw pile empty: one card a turn is enough now');
    expect(show).toHaveBeenCalledTimes(2);
  });

  it('does not say it again after an undo puts cards back', () => {
    const { show, next } = watch(game(11));
    next(game(10));
    next(game(11));
    next(game(10));
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('says nothing for a count the game was already below when first seen, as after a rejoin', () => {
    const { show, next } = watch(game(5));
    next(game(4));
    expect(show).not.toHaveBeenCalled();
    next(game(0));
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('starts again for a new deal at the same table (Play Again)', () => {
    const { show, next } = watch(game(11));
    next(game(10));
    next(game(40, 'run-2'));
    next(game(10, 'run-2'));
    expect(show).toHaveBeenCalledTimes(2);
  });

  it('ignores a game that is not being played', () => {
    const { show, next } = watch(game(11, 'run-1', 'lobby'));
    next(game(10, 'run-1', 'lobby'));
    next(null);
    expect(show).not.toHaveBeenCalled();
  });
});
