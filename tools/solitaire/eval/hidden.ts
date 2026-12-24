// Does a player's move depend on anything it must not know? The same position is shown with the draw pile in several orders.
import { seededRandom, shuffleWith } from '../../../packages/engine/src/index.js';
import { applyMove, deal, devDeck, legalMoves, makePlayer, requestOf, type GameState, type Player } from './lib.js';

export interface CheckResult {
  positions: number;
  asked: number;
  // Positions where the request, or the move, changed with the order of the draw pile.
  requestLeaks: number;
  moveLeaks: number;
  // Positions where the move changed although nothing did (a robot that uses chance or a clock): the check cannot speak for these.
  unsteady: number;
  faults: number;
}

// Mid-game positions from development deals: the written strategy with one random legal move in ten, up to four positions a deal,
// each with at least two cards in the draw pile (one card has only one order).
export async function midGamePositions(count: number, firstDeal: number): Promise<GameState[]> {
  const written = makePlayer('written');
  const out: GameState[] = [];
  for (let d = firstDeal; out.length < count; d += 1) {
    const random = seededRandom(0x5eed0000 + d);
    const seen: GameState[] = [];
    let state = deal(devDeck(d));
    while (state.gamePhase === 'playing' && state.drawPile.length >= 2) {
      if (state.drawPile.length < 88) seen.push(state);
      const legal = legalMoves(state);
      const choice = random() < 0.1 ? legal[Math.floor(random() * legal.length)]! : await written.choose(state);
      if ('fault' in choice) break;
      state = applyMove(state, choice)!;
    }
    for (let k = 0; k < 4 && seen.length > 0 && out.length < count; k += 1) out.push(seen.splice(Math.floor(random() * seen.length), 1)[0]!);
  }
  return out;
}

export async function checkHidden(player: Player, positions: readonly GameState[], shuffles: number, request: (s: GameState) => unknown = requestOf): Promise<CheckResult> {
  const r: CheckResult = { positions: positions.length, asked: 0, requestLeaks: 0, moveLeaks: 0, unsteady: 0, faults: 0 };
  const random = seededRandom(0x0c0de);
  const ask = async (s: GameState): Promise<string> => {
    r.asked += 1;
    const c = await player.choose(s);
    if ('fault' in c || !applyMove(s, c)) { r.faults += 1; return 'fault'; }
    return `${c.card}/${c.pile}`;
  };
  for (const state of positions) {
    const move = await ask(state);
    const steady = (await ask(state)) === move;
    if (!steady) r.unsteady += 1;
    const wanted = JSON.stringify(request(state));
    let requestLeak = false, moveLeak = false;
    for (let k = 0; k < shuffles; k += 1) {
      const other: GameState = { ...state, drawPile: shuffleWith(state.drawPile, random) };
      if (JSON.stringify(request(other)) !== wanted) requestLeak = true;
      if ((await ask(other)) !== move) moveLeak = true;
    }
    if (requestLeak) r.requestLeaks += 1;
    if (moveLeak && steady) r.moveLeaks += 1;
  }
  return r;
}

export const passes = (r: CheckResult): boolean => r.requestLeaks === 0 && r.moveLeaks === 0 && r.unsteady === 0 && r.faults === 0;
