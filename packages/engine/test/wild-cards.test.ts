import { describe, expect, it } from 'vitest';
import { gameStateSchema, type Card, type FoundationPile, type GameSettings } from '@upndown/shared-types';
import { deferComplement } from '../src/complement.js';
import { buildDeck } from '../src/init.js';
import { fullMontyCells } from '../src/monty.js';
import { senderLevel } from '../src/reactions.js';
import { isValidPlay, landedCard } from '../src/rules.js';
import { chooseAction, type Observation } from '../src/strategy.js';
import { createStartedGameState, playCard } from '../src/transitions.js';

const settings: GameSettings = {
  minCardValue: 2, maxCardValue: 99, handSize: 7, minPlayers: 1, maxPlayers: 1, minCardsPerTurn: 2,
  autoRefillHand: true, allowUndo: false, privateGame: false, allowCardLookup: false, wildCards: 2
};
const wild: Card = { id: 'w-1', value: 0, wild: true };
const up = (top: number): FoundationPile => ({ id: 0, type: 'ascending', topCard: { id: 't', value: top } });
const down = (top: number): FoundationPile => ({ id: 2, type: 'descending', topCard: { id: 't', value: top } });

describe('wild cards', () => {
  it('are shuffled into the deck, as many as the setting says, with no number', () => {
    const deck = buildDeck(settings);
    expect(deck).toHaveLength(98 + 2);
    expect(deck.filter((card) => card.wild)).toEqual([{ id: 'w-1', value: 0, wild: true }, { id: 'w-2', value: 0, wild: true }]);
    expect(buildDeck({ ...settings, wildCards: undefined }).some((card) => card.wild)).toBe(false);
  });

  it('go on any pile and land as a backward 10, never past 1 or 100', () => {
    expect(isValidPlay(wild, up(45))).toBe(true);
    expect(landedCard(wild, up(45))).toEqual({ id: 'w-1', value: 35, wild: true });
    expect(landedCard(wild, down(60))).toEqual({ id: 'w-1', value: 70, wild: true });
    expect(landedCard(wild, up(6)).value).toBe(1);
    expect(landedCard(wild, down(95)).value).toBe(100);
  });

  it('when played, set the pile back ten and count as a backward 10 and a wild card played', () => {
    const state = createStartedGameState({
      gameId: 'ABC123', hostId: 'p1', players: [{ id: 'p1', name: 'Ann' }], settings, isSolitaire: true, deck: buildDeck(settings)
    });
    const piles = state.foundationPiles.map((pile) => (pile.id === 0 ? { ...pile, topCard: { id: 'x', value: 50 } } : pile));
    const hand = [wild, ...state.players[0]!.hand.filter((card) => !card.wild)];
    const ready = { ...state, foundationPiles: piles, players: [{ ...state.players[0]!, hand }] };
    const next = playCard(ready, 'p1', 'w-1', 0);
    expect(next.foundationPiles[0]!.topCard).toEqual({ id: 'w-1', value: 40, wild: true });
    expect(next.statistics.players.p1).toMatchObject({ specialPlays: 1, wildsPlayed: 1, totalMovement: -10 });
  });

  it('keep their flag through the saved-game schema', () => {
    const state = createStartedGameState({
      gameId: 'ABC123', hostId: 'p1', players: [{ id: 'p1', name: 'Ann' }], settings, isSolitaire: true, deck: buildDeck(settings)
    });
    const withWild = { ...state, drawPile: [wild, ...state.drawPile] };
    expect(gameStateSchema.parse(withWild).drawPile[0]).toEqual(wild);
  });

  it('say nothing about which pile a player wants (a wild card would really love every pile)', () => {
    expect(senderLevel([wild], up(50), settings)).toBeNull();
  });

  it('are not the real card in the Full Monty: the number a wild card became stays where that card really is', () => {
    const cells = fullMontyCells({
      settings, drawPile: [{ id: 'c-40', value: 40 }], players: [{ id: 'p1', name: 'Ann', hand: [], isHost: true }],
      foundationPiles: [{ ...up(0), topCard: { id: 'w-1', value: 40, wild: true } }]
    }, 'p1');
    expect(cells[39]).toBe('draw');
  });

  it('are kept by the strategy while a good play exists, and played when nothing else will do', () => {
    const obs = (hand: Card[]): Observation => ({
      hand, piles: [up(40), { ...up(30), id: 1 }, down(70), { ...down(60), id: 3 }], drawCount: 20, otherHandSizes: [],
      cardsPlayedThisTurn: 0, required: 1, isSolitaire: true, myTurn: true, canSkip: false, canTrade: false
    });
    expect(chooseAction(obs([wild, { id: 'c-41', value: 41 }]))).toEqual({ type: 'play', cardId: 'c-41', pileId: 0 });
    // With the piles this far along, 50 can go nowhere: the wild card is the only play.
    const late: Observation = { ...obs([wild, { id: 'c-50', value: 50 }]), piles: [up(90), { ...up(85), id: 1 }, down(10), { ...down(15), id: 3 }] };
    expect(chooseAction(late)).toMatchObject({ type: 'play', cardId: 'w-1' });
  });
});

// At a table, in the written strategy that robots, hints and the coach use where there are wild cards.
describe('wild cards in the written strategy at a table', () => {
  const c = (value: number): Card => ({ id: `c-${value}`, value });
  const obs = (hand: Card[], tops: [number, number, number, number], over: Partial<Observation> = {}): Observation => ({
    hand, piles: [up(tops[0]), { ...up(tops[1]), id: 1 }, down(tops[2]), { ...down(tops[3]), id: 3 }], drawCount: 40, otherHandSizes: [7],
    cardsPlayedThisTurn: 2, required: 2, isSolitaire: false, myTurn: true, canSkip: false, canTrade: false, ...over
  });

  it('are kept once the turn\'s minimum is met: the turn ends instead', () => {
    expect(chooseAction(obs([wild, c(60)], [40, 40, 80, 80]))).toEqual({ type: 'endTurn' });
    expect(chooseAction(obs([wild], [40, 40, 80, 80]))).toEqual({ type: 'endTurn' });
  });

  it('do not stop a cheap card or a real backward 10 after the minimum', () => {
    expect(chooseAction(obs([wild, c(41)], [40, 40, 80, 80]))).toEqual({ type: 'play', cardId: 'c-41', pileId: 0 });
    expect(chooseAction(obs([wild, c(30)], [40, 41, 80, 80]))).toEqual({ type: 'play', cardId: 'c-30', pileId: 0 });
  });

  it('are still played when the minimum cannot be met without them', () => {
    expect(chooseAction(obs([wild, c(50)], [90, 90, 10, 10], { cardsPlayedThisTurn: 1 }))).toMatchObject({ type: 'play', cardId: 'w-1' });
  });

  it('are nobody\'s partner in the pair rule: a wild card is not a card of value 0', () => {
    const hand = [wild, c(10)];
    const state = obs(hand, [81, 92, 41, 16], { cardsPlayedThisTurn: 1 });
    expect(deferComplement(hand, state.piles, { cardId: 'c-10', pileId: 3 })).toBeNull();
    expect(chooseAction(state)).toEqual({ type: 'play', cardId: 'c-10', pileId: 3 });
  });

  it('are never the card the pair rule plays instead', () => {
    // 20 and 10 are a pair on a down pile. The next card of the climb is a numbered one, the wild card is not part of it.
    const hand = [wild, c(20), c(10)];
    expect(deferComplement(hand, [down(41)], { cardId: 'c-20', pileId: 2 })).toMatchObject({ cardId: 'c-10' });
    expect(deferComplement([wild, c(30), c(20), c(10)], [down(41)], { cardId: 'c-20', pileId: 2 })).toMatchObject({ cardId: 'c-10' });
  });
});

describe('the Daily Deal deck', () => {
  it('is the same for everyone on a day, and different from day to day', async () => {
    const { dailyDeck } = await import('../src/daily.js');
    expect(dailyDeck('2026-12-21')).toEqual(dailyDeck('2026-12-21'));
    expect(dailyDeck('2026-12-21')).not.toEqual(dailyDeck('2026-12-22'));
    expect(dailyDeck('2026-12-21')).toHaveLength(98);
  });
});
