import { readFileSync } from 'node:fs';
import { buildDeck, createStartedGameState, endTurn, playCard } from '@upndown/engine';
import { defaultMultiplayerSettings, type Card, type GameState, type ReactionState, type ReactionType } from '@upndown/shared-types';
import type { Deed, View } from '../../src/table-robot/index.js';

// Two-player games played by the Rust version of the robot (tools/tables/value/versus/src/bin/trace.rs): the deck, and at each decision the marks on the
// table, the seed of its chance and the move it chose. `people` says which seats marked like a person.
export interface FixtureGame { people: boolean[]; deck: number[]; moves: { seed: string; move: string; marks: number[][] }[] }
export const fixtureGames = (): FixtureGame[] => JSON.parse(readFileSync(new URL('../fixtures/table-robot-games.json', import.meta.url), 'utf8')) as FixtureGame[];
export const seedOf = (hex: string) => ({ hi: parseInt(hex.slice(0, 8), 16), lo: parseInt(hex.slice(8), 16) });

const LEVELS: (ReactionType | undefined)[] = [undefined, 'like', 'love', 'really_love'];
export const boardOf = (marks: number[][]): ReactionState => Object.fromEntries(marks.map((row, i) => [`p${i}`, Object.fromEntries(row.flatMap((level, pile) => (level ? [[pile, LEVELS[level]!]] : [])))]));

export function startOf(game: { people: boolean[]; deck: number[] }): GameState {
  const settings = defaultMultiplayerSettings;
  const cards = new Map(buildDeck(settings).map((c) => [c.value, c]));
  return createStartedGameState({
    gameId: 'TWOTWO', hostId: 'p0', settings, isSolitaire: false, deck: game.deck.map((v) => cards.get(v)!),
    players: game.people.map((person, i) => ({ id: `p${i}`, name: `P${i}`, ...(person ? {} : { robot: true }) }))
  });
}

// Does a move of the fixture in the real engine, ending the turn after the last card as the server does.
export function doMove(state: GameState, move: string): { deed: Deed; after: GameState } {
  const id = state.players[state.currentPlayerIndex]!.id;
  if (move === 'E') return { deed: { type: 'end' }, after: endTurn(state, id) };
  const [card, pile] = move.slice(1).split(':').map(Number) as [number, number];
  let after = playCard(state, id, `c-${card}`, pile);
  const me = after.players[after.currentPlayerIndex]!;
  if (after.gamePhase === 'playing' && me.id === id && me.hand.length === 0) after = endTurn(after, id);
  return { deed: { type: 'play', card, pile }, after };
}

const locked = (): Card => {
  const stop = () => { throw new Error('a hidden card was read'); };
  return new Proxy({} as Card, { get: stop, has: stop, ownKeys: stop, getOwnPropertyDescriptor: stop });
};
// The same state with every card locked that nobody but its holder may see: the draw pile, and the hands that are not robots'.
export const lockHidden = (state: GameState): GameState => ({
  ...state,
  players: state.players.map((p) => (p.robot ? p : { ...p, hand: p.hand.map(locked) })),
  drawPile: state.drawPile.map(locked)
});

// What a view may hold and nothing else, checked against the real table: throws if it names a card its seat has not seen, or has a field nobody approved.
export function assertOwnView(view: View, state: GameState, playedCards: readonly number[]): void {
  const keys = (o: object, allowed: string): void => { for (const k of Object.keys(o)) if (!allowed.split(' ').includes(k)) throw new Error(`the view has a field that is not allowed: ${k}`); };
  keys(view, 'me hand mine public');
  keys(view.public, 'settings people past skips trades skipsInARow');
  keys(view.public.settings, 'lo hi hand minCards refill skip trade silent');
  for (const m of view.public.past) keys(m, 'seat deed card pile tops turn played drawLeft sizes marks phase');
  for (const m of view.mine) keys(m, 'at drew gave');
  const own = state.players[view.me]!.hand.map((c) => c.value);
  if (view.hand.join() !== [...own].sort((a, b) => a - b).join()) throw new Error('the view holds another hand');
  const seen = new Set([...own, ...playedCards]);
  for (const c of [...view.hand, ...view.mine.flatMap((m) => m.drew), ...view.public.past.filter((m) => m.deed === 'play').map((m) => m.card)]) {
    if (!seen.has(c)) throw new Error(`the view names a hidden card: ${c}`);
  }
  for (const m of view.public.past) for (const top of m.tops) if (top !== 1 && top !== 100 && !playedCards.includes(top)) throw new Error(`the view names a hidden card: ${top}`);
}
