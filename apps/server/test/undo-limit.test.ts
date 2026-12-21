import { describe, expect, it } from 'vitest';
import { withUndoLimit } from '@upndown/shared-types';
import { defaultMultiplayerSettings } from '../src/game-manager.js';
import { lobbyWithUsers } from './helpers/rig.js';

function playFirstLegal(l: ReturnType<typeof lobbyWithUsers>, activeId: string): void {
  const state = l.room().gameState;
  const hand = state.players.find((p) => p.id === activeId)!.hand;
  for (const c of hand) {
    for (let pileId = 0; pileId < state.foundationPiles.length; pileId += 1) {
      try { l.manager.playCard(activeId, { gameId: l.gameId, cardId: c.id, pileId }); return; } catch { /* try the next */ }
    }
  }
  throw new Error('no legal play found');
}

function startedWith(limit: 'off' | 'once' | 'unlimited') {
  const l = lobbyWithUsers([{ id: 'p1' }, { id: 'p2' }], withUndoLimit(defaultMultiplayerSettings, limit));
  const started = l.manager.startGame('p1', l.gameId);
  return { l, active: started.players[started.currentPlayerIndex]!.id };
}

describe('the undo limit at a table', () => {
  it('refuses undo when the game has it off', () => {
    const { l, active } = startedWith('off');
    playFirstLegal(l, active);
    expect(() => l.manager.undoLastPlay(active, l.gameId)).toThrow('Undo is not enabled for this game');
  });

  it('allows one undo per player per game when it is once', () => {
    const { l, active } = startedWith('once');
    playFirstLegal(l, active);
    l.manager.undoLastPlay(active, l.gameId);
    playFirstLegal(l, active);
    expect(() => l.manager.undoLastPlay(active, l.gameId)).toThrow('You have already used your undo for this game');
  });

  it('allows any number of undos when it is unlimited', () => {
    const { l, active } = startedWith('unlimited');
    for (let i = 0; i < 3; i += 1) {
      playFirstLegal(l, active);
      l.manager.undoLastPlay(active, l.gameId);
    }
    expect(l.room().gameState.statistics.players[active]!.undosUsed).toBe(3);
  });

  it('still reads settings from before the limit: allowUndo on means unlimited', () => {
    const l = lobbyWithUsers([{ id: 'p1' }, { id: 'p2' }], { ...defaultMultiplayerSettings, allowUndo: true });
    const started = l.manager.startGame('p1', l.gameId);
    const active = started.players[started.currentPlayerIndex]!.id;
    playFirstLegal(l, active);
    l.manager.undoLastPlay(active, l.gameId);
    playFirstLegal(l, active);
    expect(() => l.manager.undoLastPlay(active, l.gameId)).not.toThrow();
  });
});
