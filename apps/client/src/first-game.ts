import { defaultSolitaireSettings, type GameSettings } from '@upndown/shared-types';
import { isGuidedRow } from '@upndown/profile';
import { useEffect, useState } from 'react';
import type { ProfileSource } from './profile/source.js';

// Set when a solitaire game has been started from the setup step on this device.
export const FIRST_GAME_KEY = 'upndown.solitaire.started.v1';

const started = (): boolean => {
  try { return localStorage.getItem(FIRST_GAME_KEY) !== null; } catch { return true; } // storage blocked: say nothing rather than say it every time
};
export const markSolitaireStarted = (): void => {
  try { localStorage.setItem(FIRST_GAME_KEY, '1'); } catch { /* storage blocked: the note is not shown at all */ }
};

// Still the easy rules everyone starts with, so the note does not describe a game the player has already changed.
const isStarterGame = (s: GameSettings): boolean =>
  s.minCardValue === defaultSolitaireSettings.minCardValue && s.maxCardValue === defaultSolitaireSettings.maxCardValue
  && s.handSize === defaultSolitaireSettings.handSize && !s.wildCards;

// Whether this is the player's first solitaire game: none started here, and none in their history (the account's when signed in).
// The guided lesson does not count. While the history is unknown, or cannot be read, the answer is no.
export function useFirstSolitaire(source: ProfileSource | null, settings: GameSettings): boolean {
  const [noHistory, setNoHistory] = useState(false);
  useEffect(() => {
    setNoHistory(false);
    if (!source || started()) return undefined;
    let current = true;
    source.history(null).then(
      (page) => { if (current) setNoHistory(page.next === null && !page.rows.some((row) => row.mode === 'solitaire' && !isGuidedRow(row))); },
      () => undefined
    );
    return () => { current = false; };
  }, [source]);
  return noHistory && isStarterGame(settings);
}
