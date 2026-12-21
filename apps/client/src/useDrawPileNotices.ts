import { useEffect, useRef } from 'react';
import type { GameState } from '@upndown/shared-types';

// The draw pile counts this client tells the player about, and what it says. Each is said once per game (a deal), when the pile
// is seen going from above the count to at or below it: a game first seen already below a count (a rejoin late in a game) says
// nothing for it, and an undo that puts cards back does not say it again.
export const DRAW_PILE_NOTICES: readonly { left: number; text: string }[] = [
  { left: 10, text: '10 cards left in the draw pile' },
  { left: 0, text: 'Draw pile empty: one card a turn is enough now' }
];

// One game, as far as these notices care: Play Again deals a new game at the same table, with its own run id or start time.
const dealKey = (state: GameState): string => `${state.gameId}:${state.runId ?? state.statistics.startedAtMs}`;

// Watches the game being played (solitaire or a table) and calls show with each notice as its count is reached.
export function useDrawPileNotices(state: GameState | null, show: (text: string) => void): void {
  const seen = useRef<{ key: string; lastLeft: number; said: Set<number> } | null>(null);
  const showRef = useRef(show);
  showRef.current = show;

  useEffect(() => {
    if (!state || state.gamePhase !== 'playing') return;
    const key = dealKey(state);
    const left = state.drawPile.length;
    const before = seen.current;
    if (!before || before.key !== key) {
      seen.current = { key, lastLeft: left, said: new Set(DRAW_PILE_NOTICES.filter((n) => left <= n.left).map((n) => n.left)) };
      return;
    }
    for (const notice of DRAW_PILE_NOTICES) {
      if (before.said.has(notice.left)) continue;
      if (before.lastLeft > notice.left && left <= notice.left) {
        before.said.add(notice.left);
        showRef.current(notice.text);
      }
    }
    before.lastLeft = left;
  }, [state]);
}

// Shows a notice in the app's notice line for 3.5 seconds, replacing any notice already there (as the cheat notices do).
export function timedNotice(setNotice: (text: string | null) => void, timer: { current: ReturnType<typeof setTimeout> | null }): (text: string) => void {
  return (text) => {
    if (timer.current) clearTimeout(timer.current);
    setNotice(text);
    timer.current = setTimeout(() => setNotice(null), 3500);
  };
}
