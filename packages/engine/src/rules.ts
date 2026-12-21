import type { Card, FoundationPile } from '@upndown/shared-types';

// The lowest an ascending pile and the highest a descending pile can be set back to by a wild card.
const WILD_FLOOR = 1;
const WILD_CEILING = 100;

// The card as it lands on a pile. A numbered card lands as itself. A wild card acts as a backward 10: it lands ten back from
// the pile's top (an up pile goes down by 10, a down pile up by 10, but never past 1 or 100), keeping its id and wild flag.
export function landedCard(card: Card, pile: FoundationPile): Card {
  if (!card.wild) return card;
  const top = pile.topCard.value;
  const value = pile.type === 'ascending' ? Math.max(WILD_FLOOR, top - 10) : Math.min(WILD_CEILING, top + 10);
  return { id: card.id, value, wild: true };
}

export function isValidPlay(card: Card, pile: FoundationPile): boolean {
  // A wild card goes on any pile.
  if (card.wild) return true;
  const topValue = pile.topCard.value;

  if (pile.type === 'ascending') {
    return card.value > topValue || card.value === topValue - 10;
  }

  return card.value < topValue || card.value === topValue + 10;
}

// A normal play goes the way the pile's direction says, from its top: higher on an ascending pile, lower on a descending one.
// Any other valid play is a backward 10.
export function isNormalPlay(card: Card, pile: FoundationPile): boolean {
  if (card.wild) return false;
  return pile.type === 'ascending' ? card.value > pile.topCard.value : card.value < pile.topCard.value;
}

export function hasNormalPlay(hand: readonly Card[], piles: readonly FoundationPile[]): boolean {
  return hand.some((card) => piles.some((pile) => isNormalPlay(card, pile)));
}

export function requiredCardsForTurn(minCardsPerTurn: number, drawPileCount: number): number {
  return drawPileCount === 0 ? 1 : minCardsPerTurn;
}
