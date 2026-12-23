import { defaultSolitaireSettings } from '@upndown/shared-types';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_GAME_KEY, markSolitaireStarted, useFirstSolitaire } from './first-game.js';
import type { ProfileSource } from './profile/source.js';

const source = (rows: Array<{ gameId: string; mode: string }>, next: string | null = null): ProfileSource =>
  ({ kind: 'account', load: vi.fn(), history: vi.fn(async () => ({ rows, next })) }) as unknown as ProfileSource;
const settled = async (from: ProfileSource): Promise<void> => { await waitFor(() => expect(from.history).toHaveBeenCalled()); await new Promise((r) => { setTimeout(r, 10); }); };

describe('whether this is the first solitaire game', () => {
  beforeEach(() => { window.localStorage.clear(); });

  it('says yes with no solitaire in the history; tables and the guided lesson do not count', async () => {
    const from = source([{ gameId: 'a', mode: 'multiplayer' }, { gameId: 'guided-1', mode: 'solitaire' }]);
    const { result } = renderHook(() => useFirstSolitaire(from, defaultSolitaireSettings));
    await waitFor(() => expect(result.current).toBe(true));
  });

  // Someone signed in on a new device has nothing stored there, but their account knows them.
  it('says no when the account has a solitaire game, or more games than one page', async () => {
    for (const from of [source([{ gameId: 'a', mode: 'solitaire' }]), source([{ gameId: 'a', mode: 'multiplayer' }], 'more')]) {
      const { result } = renderHook(() => useFirstSolitaire(from, defaultSolitaireSettings));
      await settled(from);
      expect(result.current).toBe(false);
    }
  });

  it('says no while the history is unknown or cannot be read, once a game was started, and for changed rules', async () => {
    expect(renderHook(() => useFirstSolitaire(null, defaultSolitaireSettings)).result.current).toBe(false);
    const broken = { ...source([]), history: vi.fn(async () => { throw new Error('offline'); }) } as unknown as ProfileSource;
    const failed = renderHook(() => useFirstSolitaire(broken, defaultSolitaireSettings));
    await settled(broken);
    expect(failed.result.current).toBe(false);
    const fresh = source([]);
    const changed = renderHook(() => useFirstSolitaire(fresh, { ...defaultSolitaireSettings, maxCardValue: 99 }));
    await settled(fresh);
    expect(changed.result.current).toBe(false);
    markSolitaireStarted();
    expect(window.localStorage.getItem(FIRST_GAME_KEY)).not.toBeNull();
    expect(renderHook(() => useFirstSolitaire(source([]), defaultSolitaireSettings)).result.current).toBe(false);
  });
});
