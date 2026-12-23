import { normalSolitaireSettings, type FoundationPile } from '@upndown/shared-types';
import { describe, expect, it } from 'vitest';
import { buildDeck, createStartedGameState, explainSoloChoice, isValidPlay, loadSoloBrain, shuffle, soloBrainFits, soloBrainRank, soloViewOf, soloWinChance, type SoloChoice, type SoloView } from '../src/index.js';
import { Eval, GONE, Node, Pos, UNSEEN } from '../src/solo-net.js';
import { startOf } from '../src/solo-brain.js';
import { tinyBrainFile } from './tiny-brain.js';

const net = loadSoloBrain(tinyBrainFile());
const seeded = (seed: number) => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x80000000; };
// The game's own rule, so the robot's copy of it is checked against the real one.
const legal = (card: number, tops: readonly number[], pile: number): boolean =>
  isValidPlay({ id: 'c', value: card }, { id: pile, type: pile < 2 ? 'ascending' : 'descending', topCard: { id: 't', value: tops[pile]! } } as FoundationPile);

// The chance of winning with best play and no peeking, worked out the plain way.
function after(tops: readonly number[], hand: number[], unseen: number[]): number {
  if (hand.length + unseen.length === 0) return 1;
  if (unseen.length === 0) return before(tops, hand, unseen);
  return unseen.reduce((sum, c) => sum + before(tops, [...hand, c], unseen.filter((x) => x !== c)), 0) / unseen.length;
}
function played(tops: readonly number[], hand: number[], unseen: number[], card: number, pile: number): number {
  return after(tops.map((t, k) => (k === pile ? card : t)), hand.filter((x) => x !== card), unseen);
}
function before(tops: readonly number[], hand: number[], unseen: number[]): number {
  let best = 0;
  for (const card of hand) for (let pile = 0; pile < 4; pile += 1) if (legal(card, tops, pile)) best = Math.max(best, played(tops, hand, unseen, card, pile));
  return best;
}

const position = (random: () => number, held: number, unseen: number): SoloView => {
  const cards = shuffle(Array.from({ length: 98 }, (_, i) => i + 2), random);
  const pick = (from: number): number => 20 + Math.floor(random() * from);
  return { tops: [pick(60), pick(60), pick(60), pick(60)], hand: cards.slice(0, held), unseen: cards.slice(held, held + unseen) };
};

// Piles nearly closed and cards close together, so that winning often hangs on which card comes next.
const tight = (random: () => number, held: number, unseen: number): SoloView => {
  const cards = shuffle(Array.from({ length: 30 }, (_, i) => i + 36), random);
  const near = (low: number): number => low + Math.floor(random() * 14);
  return { tops: [near(48), near(52), near(38), near(34)], hand: cards.slice(0, held), unseen: cards.slice(held, held + unseen) };
};

describe('the solitaire robot', () => {
  it('offers legal plays only, best first, and always one when there is one', () => {
    const random = seeded(3);
    for (let n = 0; n < 12; n += 1) {
      const view = position(random, 7, n * 3);
      const ranked = soloBrainRank(net, view, { width: 3 });
      expect(ranked.length > 0).toBe(view.hand.some((c) => [0, 1, 2, 3].some((k) => legal(c, view.tops, k))));
      for (const { card, pile } of ranked) expect(view.hand.includes(card) && legal(card, view.tops, pile)).toBe(true);
      expect(ranked.map((r) => r.value)).toEqual(ranked.map((r) => r.value).sort((a, b) => b - a));
    }
  });

  it('gives the same answer whatever order the unseen cards and the hand are listed in', () => {
    const random = seeded(5);
    for (const unseen of [2, 3, 25]) {
      const view = position(random, 7, unseen);
      const other = { tops: view.tops, hand: shuffle([...view.hand], random), unseen: [...view.unseen].reverse() };
      expect(soloBrainRank(net, other)).toEqual(soloBrainRank(net, view));
    }
  });

  it('is exactly right about the last cards, whatever the network thinks', () => {
    const random = seeded(7);
    let chancy = 0;
    for (let n = 0; n < 3000; n += 1) {
      const view = tight(random, 1 + (n % 4), n % 3);
      const truth = before(view.tops, [...view.hand], [...view.unseen]);
      const ranked = soloBrainRank(net, view);
      if (truth > 0 && truth < 1) chancy += 1;
      if (!ranked[0]) { expect(truth).toBe(0); continue; }
      const { card, pile } = ranked[0];
      expect(played(view.tops, [...view.hand], [...view.unseen], card, pile)).toBeCloseTo(truth, 9);
      for (const r of ranked) expect(Math.abs(r.value - played(view.tops, [...view.hand], [...view.unseen], r.card, r.pile))).toBeLessThan(0.0003);
    }
    expect(chancy).toBeGreaterThan(20);
  });

  // One draw ahead, worked out the plain way: for each card that could come, the network's opinion of every reply.
  it('looks one draw ahead as the plain way does, when no reply is left out', () => {
    const random = seeded(13);
    for (let n = 0; n < 6; n += 1) {
      const view = n < 3 ? position(random, 7, 5 + n * 20) : tight(random, 6, 5 + n);
      const all = { keep: 99, gap: 0, step: 99, levels: [] };
      for (const { card, pile, value } of soloBrainRank(net, view, { ...all, width: 99 })) {
        const tops = view.tops.map((t, k) => (k === pile ? card : t)) as unknown as SoloView['tops'];
        const hand = view.hand.filter((c) => c !== card);
        const plain = view.unseen.map((c) => soloBrainRank(net, { tops, hand: [...hand, c], unseen: view.unseen.filter((x) => x !== c) }, { width: 0 })[0]?.value
          ?? 0.01 * (hand.length + view.unseen.length <= 1 ? 1 : 0));
        expect(value).toBeCloseTo(plain.reduce((a, b) => a + b, 0) / plain.length, 9);
      }
    }
  });

  it('carries its sums from play to play exactly as if worked out afresh', () => {
    const e = new Eval(net, false), random = seeded(17), p = new Pos();
    const deck = shuffle(Array.from({ length: 98 }, (_, i) => i + 2), random);
    for (const c of deck) p.set(c, UNSEEN);
    p.unseen = 98;
    for (const c of deck.splice(0, 7)) p.draw(c);
    let node = Node.of(e, p);
    for (let n = 0; n < 25; n += 1) {
      const moves = node.p.moves(); if (moves.length === 0) break;
      const [card, pile] = moves[Math.floor(random() * moves.length)]!;
      const after = node.played(e, card, pile);
      expect(after.pile).toEqual(Node.of(e, after.p).pile);
      node = after.drawn(e, deck.shift()!, undefined);
      const fresh = Node.of(e, node.p);
      expect(node.pile).toEqual(fresh.pile);
      for (let c = 2; c < 100; c += 1) if (node.p.up[c] !== GONE) {
        const d = net.d, at = c * d, down = (202 - c) * d;
        expect(node.table().subarray(at, at + d)).toEqual(fresh.table().subarray(at, at + d));
        expect(node.table().subarray(down, down + d)).toEqual(fresh.table().subarray(down, down + d));
      }
    }
  });

  it('starts its round of the unseen cards where the original does', () => {
    const plain = (cards: number[], salt: number): number => {
      let h = BigInt(salt);
      for (const c of cards) { const y = BigInt.asUintN(128, (BigInt.asUintN(64, (h << 29n) | (h >> 35n)) ^ BigInt(c)) * 0x9e3779b97f4a7c15f39cc0605cedc835n); h = BigInt.asUintN(64, y) ^ (y >> 64n); }
      return Number(h >> 40n) / 2 ** 24;
    };
    const random = seeded(23);
    for (let n = 0; n < 40; n += 1) { const cards = [...position(random, 0, n * 2).unseen].sort((a, b) => a - b); expect(startOf(cards, 2 + (n % 3))).toBe(plain(cards, 2 + (n % 3))); }
  });

  it('answers with the look one draw ahead when there is no time for more', () => {
    const view = position(seeded(19), 7, 30);
    expect(soloBrainRank(net, view, { limitMs: 0 })).toEqual(soloBrainRank(net, view, { levels: [] }));
    expect(soloBrainRank(net, view, { limitMs: 1e9 })).toEqual(soloBrainRank(net, view));
  });

  it('refuses a file that is not a robot, such as a web page sent in its place', () => {
    expect(() => loadSoloBrain(new TextEncoder().encode('<!doctype html><html><head><title>UpNDown</title></head></html> ').buffer as ArrayBuffer)).toThrow();
    expect(() => loadSoloBrain(tinyBrainFile().slice(0, -4))).toThrow(/wrong length/);
  });

  it('knows the full deck with a hand of 7 or 8 only, and is told the unseen cards from low to high', () => {
    const deal = (over = {}) => {
      const settings = { ...normalSolitaireSettings, ...over };
      return createStartedGameState({ gameId: 'S', hostId: 's', players: [{ id: 's', name: 'Me' }], settings, isSolitaire: true, deck: shuffle(buildDeck(settings), seeded(9)) });
    };
    const state = deal();
    for (const handSize of [7, 8]) expect(soloBrainFits(deal({ handSize }))).toBe(true);
    for (const over of [{ maxCardValue: 59 }, { minCardValue: 3 }, { handSize: 6 }, { handSize: 9 }, { wildCards: 1 }]) expect(soloBrainFits(deal(over))).toBe(false);
    expect(soloBrainFits({ ...state, isSolitaire: false })).toBe(false);
    const view = soloViewOf(state);
    expect(view.unseen).toEqual([...view.unseen].sort((a, b) => a - b));
    expect(view.unseen).toHaveLength(90);
    expect(soloViewOf({ ...state, drawPile: [...state.drawPile].reverse() })).toEqual(view);
  });
});

describe('what is said about the robot\'s choice', () => {
  const many = [60, 61, 62, 63];
  const say = (view: SoloView, ...ranked: Array<[number, number, number]>): string[] =>
    explainSoloChoice(view, ranked.map(([card, pile, value]): SoloChoice => ({ card, pile, value })));

  it('names a backward 10, and the one that can follow it', () => {
    expect(say({ tops: [50, 1, 100, 100], hand: [40, 30, 90], unseen: many }, [40, 0, 0.3]))
      .toEqual(['A backward 10: it sets that pile back by 10 for free.', 'Your 30 can then go on that pile as a backward 10.', 'The robot puts your chance of winning after it at about 30%.']);
  });
  it('names the smallest move, and a card ten back that is still to come', () => {
    expect(say({ tops: [50, 1, 100, 100], hand: [53, 70], unseen: [43, ...many] }, [53, 0, 0.3]).slice(0, 2))
      .toEqual(['The smallest move you have (3 steps).', 'The 43 is still to come, and would be a backward 10 there.']);
  });
  it('for a bigger step, gives the robot\'s own comparison with the smallest one', () => {
    const view: SoloView = { tops: [50, 1, 100, 100], hand: [53, 92], unseen: many };
    expect(say(view, [92, 2, 0.3], [53, 0, 0.2])[0]).toBe('A bigger step (8 steps) than your smallest (3 steps, the 53 on the up pile showing 50), which the robot puts at about 20%.');
    expect(say(view, [92, 2, 0.3])[0]).toMatch(/which the robot rates lower\.$/);
    expect(say(view, [92, 2, 0.3], [53, 0, 0.299])[0]).toMatch(/which the robot rates lower\.$/);
  });
  it('mentions a pair ten apart only when it is kept and can still be used', () => {
    expect(say({ tops: [50, 1, 100, 100], hand: [53, 71, 81], unseen: many }, [53, 0, 0.3])[1]).toBe('It keeps your 71 and 81, which are ten apart.');
    expect(say({ tops: [90, 91, 20, 20], hand: [92, 71, 81], unseen: many }, [92, 1, 0.3]).join(' ')).not.toContain('ten apart');
  });
  it('says never and always only when that was worked out exactly', () => {
    expect(say({ tops: [50, 50, 100, 100], hand: [53], unseen: many }, [53, 0, 1]).at(-1)).toContain('about 99%');
    expect(say({ tops: [50, 50, 100, 100], hand: [53], unseen: many }, [53, 0, 0]).at(-1)).toContain('under 2%');
    expect(say({ tops: [50, 50, 100, 100], hand: [53], unseen: [60] }, [53, 0, 1]).at(-1)).toMatch(/the game is won whatever order/);
    expect(say({ tops: [50, 50, 100, 100], hand: [53], unseen: [60] }, [53, 0, 0.0001]).at(-1)).toMatch(/can no longer be won/);
  });
  it('shows the share of games won, not the raw worth, and leaves exact answers alone', () => {
    const cards = (from: number, n: number): number[] => Array.from({ length: n }, (_, i) => from + i);
    const view = (hand: number, unseen: number): SoloView => ({ tops: [1, 1, 100, 100], hand: cards(2, hand), unseen: cards(12, unseen) });
    // At the start, over the games it was measured on: worth 57% and 75% won with a hand of 8, worth 46% and 34% won with 7.
    expect(soloWinChance(view(8, 90), 0.57)).toBeCloseTo(0.74, 1);
    expect(soloWinChance(view(7, 91), 0.46)).toBeCloseTo(0.34, 1);
    expect(say(view(8, 88), [2, 0, 0.57]).at(-1)).toMatch(/at about 7\d%\.$/);
    for (const [hand, unseen] of [[8, 2], [7, 0], [6, 50]] as const) expect(soloWinChance(view(hand, unseen), 0.4)).toBe(0.4);
    for (const hand of [7, 8]) for (const unseen of [3, 40, 85]) {
      const shown = [0, 0.01, 0.1, 0.3, 0.5, 0.7, 0.9, 0.99, 1].map((w) => soloWinChance(view(hand, unseen), w));
      expect(shown).toEqual([...shown].sort((a, b) => a - b));
      expect(shown[0]).toBeLessThan(0.02);
      expect(shown.at(-1)).toBeGreaterThan(0.985);
      expect(shown.at(-1)).toBeLessThan(1);
    }
  });
  it('gives one to three sentences for any choice', () => {
    const random = seeded(11);
    for (let n = 0; n < 30; n += 1) {
      const view = position(random, 7, n);
      const ranked = soloBrainRank(net, view, { width: 0 });
      if (ranked.length > 0) { const said = explainSoloChoice(view, ranked); expect(said.length).toBeGreaterThan(0); expect(said.length).toBeLessThanOrEqual(3); }
    }
  });
});
