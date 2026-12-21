import { WILD_CARDS_MAX, WILD_VALUE, type Card, type FoundationPile, type GameSettings } from '@upndown/shared-types';

export function buildDeck(settings: GameSettings): Card[] {
  const deck: Card[] = [];
  for (let value = settings.minCardValue; value <= settings.maxCardValue; value += 1) {
    deck.push({ id: `c-${value}`, value });
  }
  for (let i = 1; i <= Math.min(settings.wildCards ?? 0, WILD_CARDS_MAX); i += 1) {
    deck.push({ id: `w-${i}`, value: WILD_VALUE, wild: true });
  }
  return deck;
}

// A random number in [0, 1) from the platform's cryptographic source (Web Crypto, in browsers and in Node 20+). Deals and
// trades use it: Math.random's generator can be worked out from enough of its outputs, which would tell a player the hidden
// order of the draw pile.
export function secureRandom(): number {
  const words = new Uint32Array(2);
  globalThis.crypto.getRandomValues(words);
  // 53 random bits, as Math.random gives.
  return ((words[0]! >>> 5) * 67_108_864 + (words[1]! >>> 6)) / 9_007_199_254_740_992;
}

export function shuffle<T>(input: T[], random: () => number = secureRandom): T[] {
  const out = [...input];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const tmp = out[i];
    out[i] = out[j] as T;
    out[j] = tmp as T;
  }
  return out;
}

export function createFoundationPiles(settings: GameSettings): FoundationPile[] {
  const ascendingBase = settings.minCardValue - 1;
  const descendingBase = settings.maxCardValue + 1;

  return [
    { id: 0, type: 'ascending', topCard: { id: 'f-0', value: ascendingBase } },
    { id: 1, type: 'ascending', topCard: { id: 'f-1', value: ascendingBase } },
    { id: 2, type: 'descending', topCard: { id: 'f-2', value: descendingBase } },
    { id: 3, type: 'descending', topCard: { id: 'f-3', value: descendingBase } }
  ];
}
