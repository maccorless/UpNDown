import { describe, expect, it } from 'vitest';
import { defaultMultiplayerSettings } from '../src/game-manager.js';
import { lobbyWithUsers, rig } from './helpers/rig.js';

const silent = { ...defaultMultiplayerSettings, silentTable: true };

describe('a silent table', () => {
  it('refuses a mark placed by hand', () => {
    const l = lobbyWithUsers([{ id: 'p1' }, { id: 'p2' }], silent);
    const state = l.manager.startGame('p1', l.gameId);
    const other = state.players.find((p) => p.id !== state.players[state.currentPlayerIndex]!.id)!.id;
    expect(() => l.manager.setReaction(l.gameId, other, 0, 'like')).toThrow('This is a silent table');
    expect(l.manager.getReactions(l.gameId)[other]).toBeUndefined();
  });

  it('places no auto-marks and announces no really love, even for a backward 10 in hand', () => {
    const l = lobbyWithUsers([{ id: 'p1' }, { id: 'p2' }], silent);
    const state = l.manager.startGame('p1', l.gameId);
    const other = state.players.find((p) => p.id !== state.players[state.currentPlayerIndex]!.id)!.id;
    rig(l.room, (s) => {
      const pile = s.foundationPiles[0]!;
      pile.topCard = { id: 'top', value: pile.type === 'ascending' ? 50 : 50 };
      s.players.find((p) => p.id === other)!.hand[0]!.value = pile.type === 'ascending' ? 40 : 60;
    });
    l.manager.setAutoMark(other, l.gameId, ['like', 'love', 'really_love']);
    const sync = l.manager.syncRobotReactions(l.gameId);
    expect(sync).toEqual({ changed: false, reallyLoved: [] });
    expect(l.manager.getReactions(l.gameId)).toEqual({});
  });

  it('shows robots placing no marks either', () => {
    const l = lobbyWithUsers([{ id: 'p1' }, { id: 'p2' }], silent);
    l.manager.addRobot('p1', l.gameId);
    l.manager.startGame('p1', l.gameId);
    l.manager.syncRobotReactions(l.gameId);
    expect(l.manager.getReactions(l.gameId)).toEqual({});
  });
});
