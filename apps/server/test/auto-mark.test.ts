import { describe, expect, it } from 'vitest';
import { senderLevel } from '@upndown/engine';
import { defaultMultiplayerSettings } from '../src/game-manager.js';
import { lobbyWithUsers, rig } from './helpers/rig.js';

const ALL = ['like', 'love', 'really_love'] as const;

const settings = { ...defaultMultiplayerSettings, allowUndo: true };

const started = () => {
  const l = lobbyWithUsers([{ id: 'p1' }, { id: 'p2' }], settings);
  const state = l.manager.startGame('p1', l.gameId);
  const onTurn = state.players[state.currentPlayerIndex]!.id;
  const other = state.players.find((p) => p.id !== onTurn)!.id;
  return { l, onTurn, other };
};

describe('auto-mark', () => {
  it('marks the piles for a person by the robots\' rule, which is the point of the cheat: the same marks a robot would show', () => {
    const { l, other } = started();
    expect(l.manager.syncRobotReactions(l.gameId).changed).toBe(false);
    // Give the off-turn player a card one step above pile 0's top card, so there is certainly a mark to show.
    rig(l.room, (s) => {
      const pile = s.foundationPiles[0]!;
      const card = s.players.find((p) => p.id === other)!.hand[0]!;
      card.value = pile.type === 'ascending' ? pile.topCard.value + 1 : pile.topCard.value - 1;
    });
    l.manager.setAutoMark(other, l.gameId, ALL);
    l.manager.syncRobotReactions(l.gameId);
    const state = l.room().gameState;
    const hand = state.players.find((p) => p.id === other)!.hand;
    const expected = Object.fromEntries(state.foundationPiles.flatMap((pile) => { const level = senderLevel(hand, pile, state.settings); return level ? [[pile.id, level]] : []; }));
    expect(Object.keys(expected).length).toBeGreaterThan(0);
    expect(l.manager.getReactions(l.gameId)[other]).toEqual(expected);
  });

  it('takes the marks down when it is turned off, so a stale ask does not stay on the table', () => {
    const { l, other } = started();
    l.manager.setAutoMark(other, l.gameId, ALL);
    l.manager.syncRobotReactions(l.gameId);
    l.manager.setAutoMark(other, l.gameId, []);
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]).toBeUndefined();
    expect(l.manager.syncRobotReactions(l.gameId).changed).toBe(false);
  });

  it('shows nothing for a person on turn, as for a robot on turn', () => {
    const { l, onTurn } = started();
    l.manager.setAutoMark(onTurn, l.gameId, ALL);
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[onTurn]).toBeUndefined();
  });

  it('needs no cheat to be allowed: the default game has every cheat off and a player can still switch it on', () => {
    const l = lobbyWithUsers([{ id: 'p1' }, { id: 'p2' }], { ...settings, cheatLimits: { lookup: 'off', skip: 'off', trade: 'off', hint: 'off' } });
    l.manager.startGame('p1', l.gameId);
    l.manager.setAutoMark('p2', l.gameId, ALL);
    expect(l.room().gameState.players.find((p) => p.id === 'p2')!.autoMarks).toEqual(ALL);
    expect(l.room().gameState.statistics.players.p2!.hintsUsed).toBe(0);
  });

  it('is refused before the game starts, because the seats are dealt fresh at the start', () => {
    const l = lobbyWithUsers([{ id: 'p1' }, { id: 'p2' }], settings);
    expect(() => l.manager.setAutoMark('p2', l.gameId, ALL)).toThrow('while a game is being played');
  });

  it('stays on after the player on turn undoes a play, because an undo takes back a play and not a setting', () => {
    const { l, onTurn, other } = started();
    const state = l.room().gameState;
    const hand = state.players.find((p) => p.id === onTurn)!.hand;
    let played = false;
    for (const c of hand) for (let pileId = 0; pileId < state.foundationPiles.length && !played; pileId += 1) {
      try { l.manager.playCard(onTurn, { gameId: l.gameId, cardId: c.id, pileId }); played = true; } catch { /* next */ }
    }
    expect(played).toBe(true);
    l.manager.setAutoMark(other, l.gameId, ALL);
    l.manager.undoLastPlay(onTurn, l.gameId);
    expect(l.room().gameState.players.find((p) => p.id === other)!.autoMarks).toEqual(ALL);
  });


  // A person whose best card for pile 0 is a backward 10 (really love), and who also holds a card one step off it.
  const withBackwardTen = (l: ReturnType<typeof started>['l'], other: string) => rig(l.room, (s) => {
    const pile = s.foundationPiles[0]!;
    const hand = s.players.find((p) => p.id === other)!.hand;
    hand[0]!.value = pile.type === 'ascending' ? pile.topCard.value - 10 : pile.topCard.value + 10;
    hand[1]!.value = pile.type === 'ascending' ? pile.topCard.value + 1 : pile.topCard.value - 1;
  });

  it('marks only at the levels a person chose: a really love alone marks only really loves', () => {
    const { l, other } = started();
    withBackwardTen(l, other);
    l.manager.setAutoMark(other, l.gameId, ['really_love']);
    l.manager.syncRobotReactions(l.gameId);
    const marks = Object.values(l.manager.getReactions(l.gameId)[other] ?? {});
    expect(marks).toContain('really_love');
    expect(marks.every((level) => level === 'really_love')).toBe(true);
  });

  it('marks nothing at a level left out: a pile whose best card is a backward 10 is not marked Like', () => {
    const { l, other } = started();
    withBackwardTen(l, other);
    l.manager.setAutoMark(other, l.gameId, ['like']);
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]?.[0]).toBeUndefined();
  });

  it('takes down only the levels that are unticked, when a choice is made smaller', () => {
    const { l, other } = started();
    withBackwardTen(l, other);
    l.manager.setAutoMark(other, l.gameId, ['like', 'really_love']);
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]?.[0]).toBe('really_love');
    l.manager.setAutoMark(other, l.gameId, ['like']);
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]?.[0]).toBeUndefined();
  });

  it('reports a new really love for a person once, and never a like or a love', () => {
    const { l, other } = started();
    withBackwardTen(l, other);
    l.manager.setAutoMark(other, l.gameId, ['really_love']);
    const first = l.manager.syncRobotReactions(l.gameId);
    expect(first.changed).toBe(true);
    expect(first.reallyLoved).toContainEqual({ playerId: other, pileId: 0 });
    expect(l.manager.syncRobotReactions(l.gameId)).toEqual({ changed: false, reallyLoved: [] });
    l.manager.setAutoMark(other, l.gameId, ['love']);
    expect(l.manager.syncRobotReactions(l.gameId).reallyLoved.filter((r) => r.playerId === other)).toEqual([]);
  });


  it('announces a really love once across turns: it is not announced again each time the turn comes round', () => {
    const { l, other, onTurn } = started();
    withBackwardTen(l, other);
    l.manager.setAutoMark(other, l.gameId, ALL);
    const otherAnnounced = () => l.manager.syncRobotReactions(l.gameId).reallyLoved.filter((r) => r.playerId === other && r.pileId === 0);
    expect(otherAnnounced()).toHaveLength(1);
    rig(l.room, (s) => { s.currentPlayerIndex = s.players.findIndex((p) => p.id === other); });
    expect(otherAnnounced()).toEqual([]);
    rig(l.room, (s) => { s.currentPlayerIndex = s.players.findIndex((p) => p.id === onTurn); });
    expect(otherAnnounced()).toEqual([]);
  });

  it('announces it again once the really love has stopped holding and then holds again', () => {
    const { l, other } = started();
    withBackwardTen(l, other);
    l.manager.setAutoMark(other, l.gameId, ALL);
    expect(l.manager.syncRobotReactions(l.gameId).reallyLoved.filter((r) => r.playerId === other && r.pileId === 0)).toHaveLength(1);
    rig(l.room, (s) => { const p = s.players.find((x) => x.id === other)!; p.hand[0]!.value = 40; });
    l.manager.syncRobotReactions(l.gameId);
    withBackwardTen(l, other);
    expect(l.manager.syncRobotReactions(l.gameId).reallyLoved.filter((r) => r.playerId === other && r.pileId === 0)).toHaveLength(1);
  });

  it('does not announce again a really love that was just set by hand', () => {
    const { l, other } = started();
    withBackwardTen(l, other);
    l.manager.setAutoMark(other, l.gameId, ALL);
    l.manager.noteReallyLoveAnnounced(l.gameId, other, 0);
    expect(l.manager.syncRobotReactions(l.gameId).reallyLoved.filter((r) => r.playerId === other && r.pileId === 0)).toEqual([]);
  });

  it('keeps a hand mark at a level the person has not ticked, and it is not announced again or wiped on the next play', () => {
    const { l, other } = started();
    withBackwardTen(l, other);
    l.manager.setAutoMark(other, l.gameId, ['really_love']);
    l.manager.syncRobotReactions(l.gameId);
    l.manager.setReaction(l.gameId, other, 1, 'like');
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]?.[1]).toBe('like');
    expect(l.manager.getReactions(l.gameId)[other]?.[0]).toBe('really_love');
  });

  it('keeps a hand decision to clear a pile, so the server does not mark it again this turn', () => {
    const { l, other } = started();
    withBackwardTen(l, other);
    l.manager.setAutoMark(other, l.gameId, ALL);
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]?.[0]).toBe('really_love');
    l.manager.setReaction(l.gameId, other, 0, null);
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]?.[0]).toBeUndefined();
  });

  it('turning a level off takes down only the auto-marks, and leaves the hand marks', () => {
    const { l, other } = started();
    withBackwardTen(l, other);
    l.manager.setAutoMark(other, l.gameId, ALL);
    l.manager.syncRobotReactions(l.gameId);
    l.manager.setReaction(l.gameId, other, 1, 'love');
    l.manager.setAutoMark(other, l.gameId, []);
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]).toEqual({ 1: 'love' });
  });

  it('keeps an auto-mark up through the person\'s own turn, and takes it down only once the turn is over and the pile no longer qualifies', () => {
    const { l, other, onTurn } = started();
    withBackwardTen(l, other);
    l.manager.setAutoMark(other, l.gameId, ALL);
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]?.[0]).toBe('really_love');
    // Their turn starts: the auto-mark stays, and nothing is re-marked on their turn.
    rig(l.room, (s) => { s.currentPlayerIndex = s.players.findIndex((p) => p.id === other); });
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]?.[0]).toBe('really_love');
    // Their turn is over, and they played on pile 0: the card is gone, so the mark comes down.
    rig(l.room, (s) => {
      s.currentPlayerIndex = s.players.findIndex((p) => p.id === onTurn);
      const p = s.players.find((x) => x.id === other)!;
      p.hand.forEach((card, i) => { card.value = 40 + i; });
    });
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]?.[0]).toBeUndefined();
  });

  it('keeps a person\'s own hand mark through their turn, and clears it when the turn is over', () => {
    const { l, other, onTurn } = started();
    l.manager.setReaction(l.gameId, other, 2, 'like');
    l.manager.syncRobotReactions(l.gameId);
    rig(l.room, (s) => { s.currentPlayerIndex = s.players.findIndex((p) => p.id === other); });
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]?.[2]).toBe('like');
    rig(l.room, (s) => { s.currentPlayerIndex = s.players.findIndex((p) => p.id === onTurn); });
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)[other]?.[2]).toBeUndefined();
  });
});
