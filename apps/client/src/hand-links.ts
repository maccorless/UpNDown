import type { Card, FoundationPile } from '@upndown/shared-types';
import { isBackwardTen } from './board-helpers.js';

// Cards in a hand that are 10 apart can follow one another as backward 10s (or forward, on the other kind of pile), so the hand
// shows them linked. A chain is a run of two or more cards, each 10 above the one before (12, 22, 32). A gap breaks it: 12 and
// 32 without 22 are not linked. Wild cards have no number and are never in a chain. Each chain is listed lowest card first.
export function tenChains(hand: readonly Card[]): Card[][] {
  const byValue = new Map(hand.filter((card) => !card.wild).map((card) => [card.value, card]));
  const chains: Card[][] = [];
  for (const card of [...byValue.values()].sort((a, b) => a.value - b.value)) {
    if (byValue.has(card.value - 10)) continue;
    const chain = [card];
    for (let next = byValue.get(card.value + 10); next; next = byValue.get(next.value + 10)) chain.push(next);
    if (chain.length >= 2) chains.push(chain);
  }
  return chains;
}

// How many link colors there are (App.css .linked-0 to .linked-3); chains past that reuse them in turn.
export const LINK_COLORS = 4;

// For each linked card: its chain's number (for the color), and the other cards it is linked with (for screen readers).
export function linksByCard(chains: readonly Card[][]): Map<string, { chain: number; others: number[] }> {
  const out = new Map<string, { chain: number; others: number[] }>();
  chains.forEach((chain, index) => {
    for (const card of chain) out.set(card.id, { chain: index % LINK_COLORS, others: chain.filter((c) => c !== card).map((c) => c.value) });
  });
  return out;
}

// The cards that can be played as a backward 10 on some pile as it stands. A wild card always can, so it is left out: it has
// its own star, and a card that is always on fire would stop meaning anything.
export function backwardTensNow(hand: readonly Card[], piles: readonly FoundationPile[]): Set<string> {
  return new Set(hand.filter((card) => !card.wild && piles.some((pile) => isBackwardTen(card, pile.type, pile.topCard.value))).map((card) => card.id));
}
