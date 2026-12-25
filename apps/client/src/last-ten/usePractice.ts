import { useState } from 'react';
import { lastTenDate, unpackLastTen, type LastTenDay } from '@upndown/shared-types';
import { lastTenSolved, newLastTen, nudgeLastTen, playLastTen, restartLastTen, takeBackLastTen, type LastTenGame, type LastTenPile } from '@upndown/engine';

// The first day's puzzle, which everyone has been able to see since then. It is here so that practice needs no server.
export const PRACTICE: LastTenDay = { no: 1, date: lastTenDate(1), grade: 1, ...unpackLastTen('62.44.78.56.66.16.54.46.90.18.83.73')! };

// A practice game. It knows neither the host nor the save, so nothing in it can be timed, kept, counted or sent.
export function usePractice() {
  const [game, setGame] = useState<LastTenGame | null>(null);
  return {
    game,
    solved: game !== null && lastTenSolved(game),
    start: (): void => setGame(newLastTen(PRACTICE)),
    leave: (): void => setGame(null),
    play: (card: number, pile: LastTenPile): boolean => {
      const next = game && playLastTen(game, card, pile);
      if (next) setGame(next);
      return Boolean(next);
    },
    takeBack: (): void => { if (game) setGame(takeBackLastTen(game)); },
    restart: (): void => { if (game) setGame(restartLastTen(game)); },
    nudge: (): number => {
      if (!game) return 0;
      const next = nudgeLastTen(game);
      setGame(next);
      return game.plays.length - next.plays.length;
    }
  };
}
