import { playCard } from '@upndown/engine';
import { render, screen } from '@testing-library/react';
import type { GameState } from '@upndown/shared-types';
import { describe, expect, it } from 'vitest';
import { newGuidedGame, SOLO_PLAYER_ID } from '../solitaire-games.js';
import { choseDifferently, coachFor } from './coach.js';
import { GuidedCoach } from './GuidedCoach.js';

describe('the guided first game', () => {
  it('starts with the piles explained and a backward 10 in hand', () => {
    const game = newGuidedGame();
    expect(game.players[0]!.hand.map((c) => c.value).sort((a, b) => a - b)).toEqual([11, 14, 20, 21, 35, 38]);
    expect(coachFor(game, SOLO_PLAYER_ID).topic).toBe('start');
  });

  it('wins when the coach is followed, through the backward 10, the empty draw pile and the win', () => {
    let state: GameState = newGuidedGame();
    const topics = new Set<string>();
    for (let step = 0; step < 100 && state.gamePhase === 'playing'; step += 1) {
      const view = coachFor(state, SOLO_PLAYER_ID);
      topics.add(view.topic);
      expect(view.suggestion?.cardId).toBeTruthy();
      state = playCard(state, SOLO_PLAYER_ID, view.suggestion!.cardId!, view.suggestion!.pileId!);
    }
    expect(state.gamePhase).toBe('won');
    topics.add(coachFor(state, SOLO_PLAYER_ID).topic);
    for (const topic of ['start', 'backward', 'turns', 'empty', 'won']) expect(topics).toContain(topic);
  });

  it('remarks on a different move, and never blocks it', () => {
    const game = newGuidedGame();
    const view = coachFor(game, SOLO_PLAYER_ID);
    const other = game.players[0]!.hand.find((c) => c.id !== view.suggestion!.cardId)!;
    const pile = game.foundationPiles.find((p) => p.type === 'ascending' && p.id !== view.suggestion!.pileId) ?? game.foundationPiles[0]!;
    const next = playCard(game, SOLO_PLAYER_ID, other.id, pile.id);
    expect(choseDifferently(view, game, next)).toBe(true);
    const followed = playCard(game, SOLO_PLAYER_ID, view.suggestion!.cardId!, view.suggestion!.pileId!);
    expect(choseDifferently(view, game, followed)).toBe(false);
  });

  it('shows the lesson and the move to try', () => {
    render(<GuidedCoach state={newGuidedGame()} playerId={SOLO_PLAYER_ID} />);
    expect(screen.getByTestId('guided-coach').textContent).toContain('Four piles');
    expect(screen.getByTestId('guided-move').textContent).toMatch(/^Try this: play \d+ on the (up|down) pile/);
  });
});
