import { chooseAction, isNormalPlay, observe, type Action } from '@upndown/engine';
import type { FoundationPile, GameState } from '@upndown/shared-types';
import { describeHint } from '../cheats.js';

export interface CoachView {
  // What the lesson is about, for tests and styling.
  topic: 'start' | 'backward' | 'close' | 'turns' | 'empty' | 'won' | 'lost';
  lesson: string;
  // The move the coach suggests, in words, and which card and pile to light up.
  suggestion: { text: string; cardId?: string; pileId?: number } | null;
}

const pileName = (pile: FoundationPile): string => `the ${pile.type === 'ascending' ? 'up' : 'down'} pile at ${pile.topCard.value}`;

// The lesson for where the guided game stands, and the next move. The move comes from the written strategy, which wins this
// deal, so a player who follows the coach always wins.
export function coachFor(state: GameState, playerId: string): CoachView {
  const me = state.players.find((p) => p.id === playerId);
  const played = state.statistics.players[playerId]?.cardsPlayed ?? 0;
  if (state.gamePhase === 'won') {
    return { topic: 'won', lesson: 'You won: every card is down. That earns the Graduate badge. Next, try Solitaire at Normal, or a table with friends.', suggestion: null };
  }
  if (state.gamePhase === 'lost') {
    return { topic: 'lost', lesson: 'No card can go anywhere, so this game is over. It happens: start a new game and try a different order.', suggestion: null };
  }
  const action: Action = chooseAction(observe(state, playerId));
  const hint = describeHint(action, state, playerId);
  const suggestion = { text: hint.text.replace(/^Hint: /, 'Try this: '), ...(hint.cardId ? { cardId: hint.cardId } : {}), ...(hint.pileId !== undefined ? { pileId: hint.pileId } : {}) };

  const backward = me?.hand.flatMap((card) => state.foundationPiles
    .filter((pile) => !isNormalPlay(card, pile) && (pile.type === 'ascending' ? card.value === pile.topCard.value - 10 : card.value === pile.topCard.value + 10))
    .map((pile) => ({ card, pile })))[0];

  if (state.drawPile.length === 0) {
    return { topic: 'empty', lesson: 'The draw pile is empty, so your hand no longer refills. Play out every card in your hand to win.', suggestion };
  }
  if (backward) {
    return {
      topic: 'backward',
      lesson: `The backward 10: your ${backward.card.value} is exactly 10 ${backward.pile.type === 'ascending' ? 'below' : 'above'} ${pileName(backward.pile)}, so it can go on it even though it goes the wrong way. It wins back room on that pile.`,
      suggestion
    };
  }
  if (played === 0) {
    return {
      topic: 'start',
      lesson: `Four piles: two count up from ${state.settings.minCardValue - 1}, two count down from ${state.settings.maxCardValue + 1}. A card goes on an up pile if it is higher than the top, or on a down pile if it is lower. Pick a card, then a pile.`,
      suggestion
    };
  }
  if (played >= 3 && played <= 6) {
    return {
      topic: 'turns',
      lesson: 'At a table with friends, each turn you must play at least 2 cards, then end your turn. Solitaire has no turns: your hand refills after every card.',
      suggestion
    };
  }
  return { topic: 'close', lesson: 'Keep each pile moving in small steps: the card nearest a pile\'s top wastes the least room.', suggestion };
}

// What the player did instead of the suggestion, if anything: the coach remarks on it but never blocks it.
export function choseDifferently(before: CoachView | null, previous: GameState | null, next: GameState): boolean {
  const suggested = before?.suggestion;
  if (!suggested?.cardId || suggested.pileId === undefined || !previous) return false;
  const changed = next.foundationPiles.find((pile) => previous.foundationPiles.find((p) => p.id === pile.id)?.topCard.id !== pile.topCard.id);
  if (!changed) return false;
  return changed.id !== suggested.pileId || changed.topCard.id !== suggested.cardId;
}
