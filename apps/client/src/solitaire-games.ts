import { buildDeck, createStartedGameState, newDailyState, seededRandom, shuffle, shuffleWith } from '@upndown/engine';
import { normalSolitaireSettings, type Card, type GameSettings, type GameState } from '@upndown/shared-types';

export const SOLO_PLAYER_ID = 'solo-player';

function dealSolitaire(settings: GameSettings, deck: Card[]): GameState {
  return createStartedGameState({
    gameId: 'SOLITAIRE',
    hostId: SOLO_PLAYER_ID,
    players: [{ id: SOLO_PLAYER_ID, name: 'You', color: 'cyan' as const }],
    settings,
    isSolitaire: true,
    deck
  });
}

// A new solitaire game at the player's settings, freshly shuffled.
export const newSolitaireGame = (settings: GameSettings): GameState => dealSolitaire(settings, shuffle(buildDeck(settings)));

// The day's Daily Deal: the same deck and settings for everyone (see dailyDeck). It keeps its play log, which is what is sent.
export const newDailyGame = (date: string): GameState => newDailyState(date);

// The guided first game: a short deck (2 to 41), a hand of 6, and one fixed shuffle. Seed 8 was picked because its first hand
// holds a backward 10 (11 and 21) and the written strategy wins it, so following the coach always wins.
export const GUIDED_SETTINGS: GameSettings = { ...normalSolitaireSettings, maxCardValue: 41, handSize: 6, minCardsPerTurn: 2 };
const GUIDED_SEED = 8;
export const newGuidedGame = (): GameState => dealSolitaire(GUIDED_SETTINGS, shuffleWith(buildDeck(GUIDED_SETTINGS), seededRandom(GUIDED_SEED)));
