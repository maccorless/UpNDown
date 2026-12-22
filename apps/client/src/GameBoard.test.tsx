import { fireEvent, render, screen } from '@testing-library/react';
import type { GameState } from '@upndown/shared-types';
import { describe, expect, it } from 'vitest';
import { GameBoard } from './GameBoard.js';

const WON_STATE: GameState = {
  gameId: 'LOCAL',
  hostId: 'solo-player',
  players: [
    {
      id: 'solo-player',
      name: 'You',
      hand: [{ id: 'c1', value: 42 }],
      isHost: true
    }
  ],
  foundationPiles: [
    { id: 0, type: 'ascending', topCard: { id: 'p0', value: 1 } },
    { id: 1, type: 'ascending', topCard: { id: 'p1', value: 1 } },
    { id: 2, type: 'descending', topCard: { id: 'p2', value: 100 } },
    { id: 3, type: 'descending', topCard: { id: 'p3', value: 100 } }
  ],
  drawPile: [],
  currentPlayerIndex: 0,
  gamePhase: 'won',
  cardsPlayedThisTurn: 0,
  statistics: {
    turns: 0,
    startedAtMs: Date.now(),
    endedAtMs: Date.now(),
    players: {
      'solo-player': {
        cardsPlayed: 0,
        totalMovement: 0,
        specialPlays: 0,
        nasCheatsUsed: 0, skipsUsed: 0, tradesUsed: 0, lookupsUsed: 0, nasChecksUsed: 0, montyUsed: 0, hintsUsed: 0, undosUsed: 0, marksPlaced: 0, lifelines: 0, markFollows: 0
      }
    }
  },
  settings: {
    minCardValue: 1,
    maxCardValue: 100,
    handSize: 7,
    minPlayers: 1,
    maxPlayers: 1,
    minCardsPerTurn: 2,
    autoRefillHand: true,
    allowUndo: false,
    privateGame: false,
    allowCardLookup: false
  },
  isSolitaire: true
};

describe('GameBoard', () => {
  // "Right now" is the promise: the same hand and piles show no fire while someone else is on turn.
  it('sets a card on fire when it can be played now as a backward 10, and only on your own turn', () => {
    const board = (currentPlayerIndex: number) => (
      <GameBoard
        mode="multiplayer" showArrows playerId="me" selectedCardId={null} setSelectedCardId={() => {}} onPlayPile={() => {}}
        gameState={{
          ...WON_STATE, gamePhase: 'playing', isSolitaire: false, currentPlayerIndex,
          players: [
            { id: 'me', name: 'Me', isHost: true, hand: [{ id: 'c-30', value: 30 }, { id: 'c-45', value: 45 }] },
            { id: 'ann', name: 'Ann', isHost: false, hand: [{ id: 'c-60', value: 60 }] }
          ],
          foundationPiles: WON_STATE.foundationPiles.map((pile) => (pile.id === 0 ? { ...pile, topCard: { id: 'p0', value: 40 } } : pile))
        }}
      />
    );
    const { rerender } = render(board(0));
    expect(screen.getAllByTestId('card-flames')).toHaveLength(1);
    expect(screen.getByTestId('hand-card-c-30').getAttribute('aria-label')).toBe('Card 30, can be played now as a backward 10');
    rerender(board(1));
    expect(screen.queryByTestId('card-flames')).toBeNull();
  });

  it('shows the pile arrows only when this viewer has them on', () => {
    const board = (showArrows: boolean) => (
      <GameBoard mode="solitaire" showArrows={showArrows} gameState={WON_STATE} selectedCardId={null} setSelectedCardId={() => {}} onPlayPile={() => {}} />
    );
    const { container, rerender } = render(board(true));
    expect(container.querySelectorAll('.pile-arrow').length).toBeGreaterThan(0);
    rerender(board(false));
    expect(container.querySelectorAll('.pile-arrow')).toHaveLength(0);
  });

  it('dismisses end-state splash on Escape', () => {
    render(
      <GameBoard
        mode="solitaire"
        showArrows
        gameState={WON_STATE}
        selectedCardId={null}
        setSelectedCardId={() => {}}
        onPlayPile={() => {}}
      />
    );

    expect(screen.getByTestId('phase-splash')).toBeTruthy();
    // A win scores 100.
    expect(screen.getByTestId('splash-score').textContent).toBe('Score 100 / 100');
    expect(screen.queryByTestId('phase-banner')).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('phase-splash')).toBeNull();
  });

  // A player who cannot tell how many plays are still owed sits on a disabled End Turn button with no explanation.
  const PLAYING_STATE: GameState = {
    ...WON_STATE,
    hostId: 'p1',
    players: [
      { id: 'p1', name: 'Ken', hand: [{ id: 'c1', value: 33 }, { id: 'c2', value: 60 }], isHost: true, color: 'red' },
      { id: 'p2', name: 'Ann', hand: [{ id: 'c3', value: 70 }, { id: 'c4', value: 80 }], isHost: false, color: 'orange' }
    ],
    foundationPiles: [
      { id: 0, type: 'ascending', topCard: { id: 'p0', value: 43 } },
      { id: 1, type: 'ascending', topCard: { id: 'p1', value: 20 } },
      { id: 2, type: 'descending', topCard: { id: 'p2', value: 84 } },
      { id: 3, type: 'descending', topCard: { id: 'p3', value: 50 } }
    ],
    drawPile: [{ id: 'd1', value: 5 }, { id: 'd2', value: 6 }, { id: 'd3', value: 7 }],
    gamePhase: 'playing',
    cardsPlayedThisTurn: 1,
    isSolitaire: false,
    settings: { ...WON_STATE.settings, minCardValue: 2, maxCardValue: 99, minPlayers: 2, maxPlayers: 6 }
  };

  const renderPlaying = (playerId: string, selectedCardId: string | null) => render(
    <GameBoard
      mode="multiplayer"
      showArrows
      gameState={PLAYING_STATE}
      playerId={playerId}
      selectedCardId={selectedCardId}
      setSelectedCardId={() => {}}
      onPlayPile={() => {}}
      onEndTurn={() => {}}
    />
  );

  it('shows a wild card in hand as a star, and plays its landing when it lands on a pile', () => {
    const withWild: GameState = { ...PLAYING_STATE, players: [{ ...PLAYING_STATE.players[0]!, hand: [{ id: 'w-1', value: 0, wild: true }, ...PLAYING_STATE.players[0]!.hand] }, PLAYING_STATE.players[1]!] };
    const board = (state: GameState) => (
      <GameBoard mode="multiplayer" showArrows gameState={state} playerId="p1" selectedCardId={null} setSelectedCardId={() => {}} onPlayPile={() => {}} />
    );
    const { rerender } = render(board(withWild));
    expect(screen.getByLabelText('Wild card: a backward 10 on any pile').textContent).toBe('★');
    expect(screen.queryByTestId('wild-landing-0')).toBeNull();
    const landed: GameState = { ...withWild, foundationPiles: withWild.foundationPiles.map((pile) => (pile.id === 0 ? { ...pile, topCard: { id: 'w-1', value: 33, wild: true as const } } : pile)) };
    rerender(board(landed));
    expect(screen.getByTestId('wild-landing-0')).toBeTruthy();
    expect(screen.getByTestId('pile-top-0').firstChild?.textContent).toBe('33');
  });

  it('shows mark slots at a table, and none at a silent table', () => {
    const board = (state: GameState) => (
      <GameBoard mode="multiplayer" showArrows gameState={state} playerId="p2" selectedCardId={null} setSelectedCardId={() => {}} onPlayPile={() => {}} onSetReaction={() => {}} />
    );
    const { container, rerender } = render(board(PLAYING_STATE));
    expect(container.querySelectorAll('.reaction-slot').length).toBeGreaterThan(0);
    rerender(board({ ...PLAYING_STATE, settings: { ...PLAYING_STATE.settings, silentTable: true } }));
    expect(container.querySelectorAll('.reaction-slot')).toHaveLength(0);
  });

  it('tells the active player how many of the required plays are done, and nobody else', () => {
    const { unmount } = renderPlaying('p1', null);
    expect(screen.getByTestId('turn-progress').textContent).toBe('1 of 2 played');
    unmount();

    renderPlaying('p2', null);
    expect(screen.queryByTestId('turn-progress')).toBeNull();
  });

  it('shows a robot\'s last turn beside its name, and nothing beside a person', () => {
    const robotId = PLAYING_STATE.players[1]!.id;
    const state: GameState = {
      ...PLAYING_STATE,
      players: PLAYING_STATE.players.map((p) => (p.id === robotId ? { ...p, robot: true } : p)),
      lastTurnPlays: { [robotId]: [{ id: 'c-12', value: 12 }, { id: 'c-9', value: 9 }] }
    };
    render(
      <GameBoard mode="multiplayer" showArrows gameState={state} playerId={PLAYING_STATE.players[0]!.id} selectedCardId={null} setSelectedCardId={() => {}} onPlayPile={() => {}} onEndTurn={() => {}} />
    );
    expect(screen.getByRole('img', { name: 'Last turn: 12, 9' })).toBeTruthy();
    expect(screen.getAllByRole('img', { name: /Last turn/ })).toHaveLength(1);
  });

  it('badges a pile only when the selected card would be a backward 10 there', () => {
    const { unmount } = renderPlaying('p1', 'c1'); // 33 is exactly 10 below the ascending 43
    expect(screen.getByTestId('pile-0').textContent).toContain('\u221210');
    expect(screen.getByTestId('pile-0').getAttribute('aria-label')).toContain('backward ten');
    expect(screen.getByTestId('pile-1').textContent).not.toContain('10'); // 33 > 20 is an ordinary play
    unmount();

    renderPlaying('p1', 'c2'); // 60 is an ordinary forward play on the ascending 43
    expect(screen.getByTestId('pile-0').textContent).not.toContain('\u221210');
  });

  it('shows cards left across the draw pile and every hand', () => {
    renderPlaying('p1', null);
    expect(screen.getByText('7 left \u00b7 draw pile 3')).toBeTruthy();
  });
});
