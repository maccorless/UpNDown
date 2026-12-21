import { useEffect, useRef, useState } from 'react';
import type { FoundationPile } from '@upndown/shared-types';

// How long the wild card's face shows on the pile before it has turned into the number it became.
export const WILD_LANDING_MS = 900;

// The piles a wild card has just landed on, for the moment its star face turns into the backward-10 card it became. A pile
// first seen with a wild card already on top (a rejoin, a restored game) does not play it.
export function useWildLanding(piles: readonly FoundationPile[]): number[] {
  const tops = useRef<Map<number, string> | null>(null);
  const [landing, setLanding] = useState<number[]>([]);
  const key = piles.map((pile) => `${pile.id}:${pile.topCard.id}`).join(',');

  useEffect(() => {
    const before = tops.current;
    tops.current = new Map(piles.map((pile) => [pile.id, pile.topCard.id]));
    if (!before) return undefined;
    const landed = piles.filter((pile) => pile.topCard.wild && before.get(pile.id) !== pile.topCard.id).map((pile) => pile.id);
    if (landed.length === 0) return undefined;
    setLanding((now) => [...new Set([...now, ...landed])]);
    const timer = setTimeout(() => setLanding((now) => now.filter((id) => !landed.includes(id))), WILD_LANDING_MS);
    return () => clearTimeout(timer);
    // `key` says when any pile's top card changed.
  }, [key]);

  return landing;
}
