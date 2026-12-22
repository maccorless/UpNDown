import { describe, expect, it } from 'vitest';
import { defaultMultiplayerSettings } from '../src/game-manager.js';
import { lobbyWithUsers, rig } from './helpers/rig.js';

// A player's mark on a pile says "I want to play here". Once they have played there it has done its job, so it goes at once;
// their marks on the other piles stay until their turn is over.
describe('a mark on the pile a player plays on', () => {
  // Marks are set off turn; then the turn comes round to that player, with a card that certainly plays on pile 0.
  const started = (marks: Record<number, 'like' | 'love'>) => {
    const l = lobbyWithUsers([{ id: 'p1' }, { id: 'p2' }], defaultMultiplayerSettings);
    const state = l.manager.startGame('p1', l.gameId);
    const index = (state.currentPlayerIndex + 1) % 2;
    const onTurn = state.players[index]!.id;
    for (const [pileId, level] of Object.entries(marks)) l.manager.setReaction(l.gameId, onTurn, Number(pileId), level);
    l.manager.syncRobotReactions(l.gameId);
    rig(l.room, (s) => {
      s.currentPlayerIndex = index;
      const pile = s.foundationPiles[0]!;
      const card = s.players.find((p) => p.id === onTurn)!.hand[0]!;
      card.value = pile.type === 'ascending' ? pile.topCard.value + 1 : pile.topCard.value - 1;
    });
    const cardId = l.room().gameState.players.find((p) => p.id === onTurn)!.hand[0]!.id;
    return { l, onTurn, cardId };
  };

  it('goes when they play there, and the others stay until the turn is over', () => {
    const { l, onTurn, cardId } = started({ 0: 'love', 1: 'like' });
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[onTurn]).toEqual({ 0: 'love', 1: 'like' });
    l.manager.playCard(onTurn, { gameId: l.gameId, cardId, pileId: 0 });
    expect(l.manager.syncRobotReactions(l.gameId).changed).toBe(true);
    expect(l.manager.getReactions(l.gameId)[onTurn]).toEqual({ 1: 'like' });
    expect(l.manager.syncRobotReactions(l.gameId).changed).toBe(false);
  });

  it('leaves the marks alone when they play on a pile they had not marked', () => {
    const { l, onTurn, cardId } = started({ 2: 'love' });
    l.manager.syncRobotReactions(l.gameId);
    l.manager.playCard(onTurn, { gameId: l.gameId, cardId, pileId: 0 });
    expect(l.manager.syncRobotReactions(l.gameId).changed).toBe(false);
    expect(l.manager.getReactions(l.gameId)[onTurn]).toEqual({ 2: 'love' });
  });
});

// With auto-mark on, the pile just played on is marked again from the cards still in hand: the mark is refreshed, not lost.
describe('an auto-mark on the pile a player plays on', () => {
  const ALL = ['like', 'love', 'really_love'] as const;

  it('comes back at once when they still have a good card for that pile, and goes when they do not', () => {
    const l = lobbyWithUsers([{ id: 'p1' }, { id: 'p2' }], defaultMultiplayerSettings);
    const state = l.manager.startGame('p1', l.gameId);
    const onTurn = state.players[state.currentPlayerIndex]!.id;
    l.manager.setAutoMark(onTurn, l.gameId, ALL);
    // Pile 0 is ascending from 1: give the player 2 and 3, and nothing else near it.
    rig(l.room, (s) => {
      const me = s.players.find((p) => p.id === onTurn)!;
      const pile = s.foundationPiles[0]!;
      pile.topCard = { id: 'p0', value: 1 };
      me.hand = [{ id: 'c-2', value: 2 }, { id: 'c-3', value: 3 }, { id: 'c-60', value: 60 }, { id: 'c-70', value: 70 }, { id: 'c-80', value: 80 }];
      s.drawPile = s.drawPile.filter((c) => ![2, 3, 60, 70, 80].includes(c.value));
    });
    l.manager.syncRobotReactions(l.gameId);
    l.manager.playCard(onTurn, { gameId: l.gameId, cardId: 'c-2', pileId: 0 });
    expect(l.manager.syncRobotReactions(l.gameId).changed).toBe(true);
    expect(l.manager.getReactions(l.gameId)[onTurn]?.[0]).toBe('love');
    l.manager.playCard(onTurn, { gameId: l.gameId, cardId: 'c-3', pileId: 0 });
    expect(l.manager.getReactions(l.gameId)[onTurn]?.[0]).toBeUndefined();
  });
});

// Nothing is left to play, so the turn passes without an End Turn.
describe('playing the last card in hand', () => {
  it('ends the turn by itself', () => {
    const l = lobbyWithUsers([{ id: 'p1' }, { id: 'p2' }], defaultMultiplayerSettings);
    const state = l.manager.startGame('p1', l.gameId);
    const onTurn = state.players[state.currentPlayerIndex]!.id;
    rig(l.room, (s) => {
      const me = s.players.find((p) => p.id === onTurn)!;
      s.foundationPiles[0]!.topCard = { id: 'p0', value: 1 };
      me.hand = [{ id: 'c-2', value: 2 }, { id: 'c-3', value: 3 }];
      s.drawPile = s.drawPile.filter((c) => c.value !== 2 && c.value !== 3);
    });
    const afterFirst = l.manager.playCard(onTurn, { gameId: l.gameId, cardId: 'c-2', pileId: 0 });
    expect(afterFirst.players[afterFirst.currentPlayerIndex]!.id).toBe(onTurn);
    const afterLast = l.manager.playCard(onTurn, { gameId: l.gameId, cardId: 'c-3', pileId: 0 });
    expect(afterLast.players[afterLast.currentPlayerIndex]!.id).not.toBe(onTurn);
    expect(afterLast.cardsPlayedThisTurn).toBe(0);
    expect(afterLast.players.find((p) => p.id === onTurn)!.hand.length).toBeGreaterThan(0);
  });
});
