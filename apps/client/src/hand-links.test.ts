import { describe, expect, it } from 'vitest';
import type { Card } from '@upndown/shared-types';
import { backwardTensNow, linksByCard, tenChains } from './hand-links.js';

const hand = (...values: number[]): Card[] => values.map((value) => ({ id: `c-${value}`, value }));
const values = (chains: Card[][]): number[][] => chains.map((chain) => chain.map((card) => card.value));

describe('cards 10 apart in a hand', () => {
  it('links two, three or four cards that are each 10 apart, lowest first', () => {
    expect(values(tenChains(hand(12, 22)))).toEqual([[12, 22]]);
    expect(values(tenChains(hand(45, 15, 35, 25)))).toEqual([[15, 25, 35, 45]]);
    expect(values(tenChains(hand(7, 17, 27, 50)))).toEqual([[7, 17, 27]]);
  });

  it('keeps separate chains apart, and links nothing across a gap', () => {
    expect(values(tenChains(hand(12, 22, 33, 43, 60)))).toEqual([[12, 22], [33, 43]]);
    expect(tenChains(hand(12, 32))).toEqual([]);
    expect(values(tenChains(hand(12, 22, 42, 52)))).toEqual([[12, 22], [42, 52]]);
  });

  it('never links a wild card', () => {
    expect(values(tenChains([...hand(30, 40), { id: 'w-1', value: 0, wild: true }]))).toEqual([[30, 40]]);
  });

  it('gives each card its chain and the cards it is linked with', () => {
    const links = linksByCard(tenChains(hand(12, 22, 32, 55, 65)));
    expect(links.get('c-22')).toEqual({ chain: 0, others: [12, 32] });
    expect(links.get('c-65')).toEqual({ chain: 1, others: [55] });
    expect(links.has('c-99')).toBe(false);
  });
});

describe('cards that can be played now as a backward 10', () => {
  const piles = [
    { id: 0, type: 'ascending' as const, topCard: { id: 'a', value: 40 } },
    { id: 2, type: 'descending' as const, topCard: { id: 'd', value: 60 } }
  ];

  it('are the ones exactly 10 back on a pile: below an up pile, above a down pile', () => {
    expect([...backwardTensNow(hand(30, 50, 70, 41), piles)]).toEqual(['c-30', 'c-70']);
  });

  it('leave out a wild card, which always could', () => {
    expect(backwardTensNow([{ id: 'w-1', value: 0, wild: true }], piles).size).toBe(0);
  });
});
