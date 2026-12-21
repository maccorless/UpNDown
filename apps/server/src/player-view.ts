import type { Card, GameState, ReconnectionView } from '@upndown/shared-types';

const hiddenCards = (count: number, tag: string): Card[] =>
  Array.from({ length: count }, (_unused, index) => ({ id: `hidden-${tag}-${index}`, value: 0 }));

// Other players' hands and the draw pile are replaced by same-length placeholders so clients keep the counts but not the cards.
// A player's auto-mark choices are theirs alone, so they are dropped from everyone else's view.
export function toPlayerView(state: GameState, viewerId: string, reconnection?: ReconnectionView, runId?: string | null): GameState {
  return {
    ...state,
    ...(runId ? { runId } : {}),
    ...(reconnection ? { reconnection } : {}),
    drawPile: hiddenCards(state.drawPile.length, 'draw'),
    players: state.players.map((player) => {
      if (player.id === viewerId) return player;
      const others = { ...player, hand: hiddenCards(player.hand.length, player.id) };
      delete others.autoMarks;
      return others;
    })
  };
}
