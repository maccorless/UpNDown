// A game's score, 0 to 100. A win scores 100. A loss scores on a curve that rewards the last few cards most, so playing the
// last cards out is worth it: 99 times the share of the deck played, cubed, rounded down. With 98 cards, ending with 49 left
// scores 12, with 10 left 71, with 3 left 90 and with 1 left 96. Only a win reaches 100. Cards left count the same in hands and
// in the draw pile. An abandoned game has no score.
export const SCORE_WIN = 100;
const SCORE_LOSS_MAX = 99;
const SCORE_POWER = 3;

export interface ScoredGame {
  outcome: 'won' | 'lost' | 'abandoned';
  cardsTotal: number;
  cardsLeft: number;
}

export function gameScore(game: ScoredGame): number | null {
  if (game.outcome === 'abandoned' || game.cardsTotal <= 0) return null;
  if (game.outcome === 'won') return SCORE_WIN;
  const played = Math.max(0, Math.min(game.cardsTotal, game.cardsTotal - game.cardsLeft));
  return Math.floor(SCORE_LOSS_MAX * (played / game.cardsTotal) ** SCORE_POWER);
}
