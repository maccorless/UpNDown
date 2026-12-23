import { dailyDayNumber, dailyDealSettings, type Card, type GameState } from '@upndown/shared-types';
import { buildDeck } from './init.js';
import { seededRandom, shuffleWith } from './simulate.js';
import { createStartedGameState, playCard } from './transitions.js';

// Mixed into the day's number, so day 0's deal is not seed 0's deal used elsewhere.
const DAILY_SALT = 0x5eed_da11;

// The day's deck, shuffled from its date: everyone who plays the day gets this order.
export function dailyDeck(date: string): Card[] {
  const day = dailyDayNumber(date);
  if (day === null) throw new Error(`Not a date: ${date}`);
  return shuffleWith(buildDeck(dailyDealSettings(date)), seededRandom((DAILY_SALT ^ Math.imul(day + 1, 0x9e3779b1)) >>> 0));
}

export const DAILY_PLAYER_ID = 'solo-player';

// The day's game as dealt, keeping its play log (so the plays can be sent and replayed).
export function newDailyState(date: string): GameState {
  const state = createStartedGameState({
    gameId: 'SOLITAIRE',
    hostId: DAILY_PLAYER_ID,
    players: [{ id: DAILY_PLAYER_ID, name: 'You', color: 'cyan' as const }],
    settings: dailyDealSettings(date),
    isSolitaire: true,
    deck: dailyDeck(date)
  });
  return { ...state, playLog: [] };
}

// The day's game after these plays, or null when one of them is not a legal play at that point.
export function replayDaily(date: string, plays: readonly (readonly [string, number])[]): GameState | null {
  let state = newDailyState(date);
  for (const [cardId, pileId] of plays) {
    try {
      state = playCard(state, DAILY_PLAYER_ID, cardId, pileId);
    } catch {
      return null;
    }
  }
  return state;
}
