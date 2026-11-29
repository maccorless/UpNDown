// Window experiment: does starting a backward-10 window (and committing to the full sequence) change the official score of a solitaire game?
// Protocol: docs/plans/2026-11-28-window-experiment-protocol.md. Run from packages/engine:
//
//   npx tsx tools/window-experiment.ts checks
//   npx tsx tools/window-experiment.ts run --deals 200 --first 0 [--stronger --worlds 8] [--out file.json]
//
// Setting: solitaire table s3-solo-99-h7 (cards 2 to 99, hand 7). Fresh deals: seeds FRESH_BASE + index, never used for training or evaluation.
// The deployed continuation is models/hint.json (Tier A: it sees the screen only). The stronger continuation is the solitaire search teacher
// (searchPolicy), which samples the hidden cards itself. Every branch uses the engine's own rules (playCard, scoreGame).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Card, GameState } from '@upndown/shared-types';
import {
  buildDeck, buildNetInput, createStartedGameState, loadNetwork, NET_END, networkLogits, observe, playCard, scoreGame, searchPolicy,
  seededRandom, shuffleWith, solveSolitaire, tableById, type GameRecord, type Network, type NetworkWeights
} from '../src/index.js';

export const TABLE_ID = 's3-solo-99-h7';
export const SETTINGS = tableById(TABLE_ID).settings;
export const FRESH_BASE = 20_000_000; // seeds 1,000,000 (train), 5,000,000 (validation) and 9,000,000 (test) are used elsewhere
const PLAYER = 'p1';
const MODEL_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'models');

export interface Move { cardId: string; pileId: number }
export type Mover = (state: GameState) => Move | null;

export function loadNet(file: string): Network {
  const full = path.isAbsolute(file) ? file : path.join(MODEL_DIR, file);
  const net = loadNetwork(JSON.parse(readFileSync(full, 'utf8')) as NetworkWeights);
  // Tier B reads the draw pile's values through the played-card record, so a seat using it would see the hidden cards.
  if (net.tierB) throw new Error(`${file} is Tier B: its record reads the hidden draw pile, so it is not used in this experiment`);
  return net;
}

export function newDeal(seed: number): GameState {
  return createStartedGameState({
    gameId: 'WINDOW', hostId: PLAYER, players: [{ id: PLAYER, name: 'P1' }], settings: SETTINGS, isSolitaire: true,
    deck: shuffleWith(buildDeck(SETTINGS), seededRandom(seed))
  });
}

// What a seat may see: the same state with the draw pile's values hidden. Only its size is kept (the network reads the count).
export function seenBy(state: GameState): GameState {
  return { ...state, drawPile: state.drawPile.map((_, i) => ({ id: `hidden-${i}`, value: 0 })) };
}

// The network's greedy choice (the same rule as NetworkAdvisor in apps/server/src/robot-brain.ts).
export function networkMover(net: Network): Mover {
  return (state) => {
    const me = state.players[0]!;
    const input = buildNetInput(seenBy(state), { tierB: net.tierB, reactionsOn: net.reactions, pairRule: net.pairRule });
    const logits = networkLogits(net, input);
    let best = -1;
    for (let a = 0; a < input.mask.length; a += 1) if (input.mask[a] === 1 && (best < 0 || logits[a]! > logits[best]!)) best = a;
    if (best < 0 || best === NET_END) return null;
    const card = me.hand[Math.floor(best / 4)];
    const pileId = input.canon[best % 4];
    return card && pileId !== undefined ? { cardId: card.id, pileId } : null;
  };
}

// The solitaire search teacher. It sees what a player sees (observe) and samples the hidden cards itself.
export function searchMover(worlds: number, seed: number): Mover {
  const policy = searchPolicy({ settings: SETTINGS, worlds });
  const random = seededRandom(seed);
  return (state) => {
    const action = policy(observe(state, PLAYER), random);
    return action.type === 'play' ? { cardId: action.cardId, pileId: action.pileId } : null;
  };
}

// The window, as the original comparison (initiate.ts) defined it. An ascending pile with top T is eligible when the hand holds a card L > T
// whose partner L+10 is also in hand, and a card w with L < w < L+10. Piles are checked in id order, cards in hand order.
export interface Window { pileId: number; L: number }
export function windowAt(state: GameState): Window | null {
  const hand = state.players[0]!.hand.map((c) => c.value);
  for (const pile of state.foundationPiles.filter((p) => p.type === 'ascending')) {
    const top = pile.topCard.value;
    const L = hand.find((v) => v > top && hand.includes(v + 10) && v + 10 <= SETTINGS.maxCardValue && hand.some((w) => w > v && w < v + 10));
    if (L !== undefined) return { pileId: pile.id, L };
  }
  return null;
}

const pileTop = (state: GameState, pileId: number): number => state.foundationPiles.find((p) => p.id === pileId)!.topCard.value;
const handCard = (state: GameState, value: number): Card | undefined => state.players[0]!.hand.find((c) => c.value === value);

// The opener: the smallest window card in hand. It is the first card of the forced sequence.
export function opener(state: GameState, w: Window): Move | null {
  const values = state.players[0]!.hand.map((c) => c.value).filter((v) => v > w.L && v < w.L + 10).sort((a, b) => a - b);
  const card = values.length ? handCard(state, values[0]!) : undefined;
  return card ? { cardId: card.id, pileId: w.pileId } : null;
}

export interface Sequence { state: GameState; windowCards: number; interrupted: string | null }

// The full window sequence. Each step plays the smallest window card in hand that is above the pile top (cards drawn into the window are
// played too, as they come), then the partner L+10, then L as a backward 10. A step the engine rejects, or a missing partner or L, stops the
// forcing: the state is handed back and the branch continues with its continuation policy. Interruptions are counted and reported.
export function forcedSequence(start: GameState, w: Window): Sequence {
  let s = start;
  let windowCards = 0;
  for (let i = 0; i < 60; i += 1) {
    const top = pileTop(s, w.pileId);
    const values = s.players[0]!.hand.map((c) => c.value).filter((v) => v > top && v > w.L && v < w.L + 10).sort((a, b) => a - b);
    if (values.length === 0) break;
    const card = handCard(s, values[0]!)!;
    try { s = playCard(s, PLAYER, card.id, w.pileId); windowCards += 1; } catch (err) { return { state: s, windowCards, interrupted: `window card ${card.value} rejected: ${(err as Error).message}` }; }
  }
  for (const value of [w.L + 10, w.L]) {
    const card = handCard(s, value);
    if (!card) return { state: s, windowCards, interrupted: `${value} not in hand` };
    try { s = playCard(s, PLAYER, card.id, w.pileId); } catch (err) { return { state: s, windowCards, interrupted: `${value} rejected: ${(err as Error).message}` }; }
  }
  return { state: s, windowCards, interrupted: null };
}

// Plays a state to the end with a mover. A mover that has no move ends the game as lost.
export function finish(start: GameState, mover: Mover): GameRecord & { steps: number } {
  let s = start;
  let steps = 0;
  for (let i = 0; i < 500 && s.gamePhase === 'playing'; i += 1) {
    const move = mover(s);
    if (!move) break;
    s = playCard(s, PLAYER, move.cardId, move.pileId);
    steps += 1;
  }
  const drawLeft = s.drawPile.length;
  const inHands = s.players[0]!.hand.length;
  return { outcome: s.gamePhase === 'won' ? 'won' : 'lost', cardsLeft: drawLeft + inHands, drawLeft, cardsTotal: SETTINGS.maxCardValue - SETTINGS.minCardValue + 1, turns: 0, steps };
}

export interface DealResult {
  seed: number;
  eligible: boolean;
  forkStep: number | null;
  windowL: number | null;
  first: { move: string | null; isWindow: boolean } | null;
  scores: { A: number; B: number; C: number } | null;
  wins: { A: boolean; B: boolean; C: boolean } | null;
  windowCards: number | null;
  interrupted: string | null;
}

// One deal: the deployed policy plays from the deal until the first eligible state; the fork is then played three ways with the same continuation.
export function runDeal(seed: number, pre: Mover, continuation: () => Mover): DealResult {
  let s = newDeal(seed);
  let forkStep: number | null = null;
  let w: Window | null = null;
  for (let i = 0; i < 500 && s.gamePhase === 'playing'; i += 1) {
    w = windowAt(s);
    if (w) { forkStep = i; break; }
    const move = pre(s);
    if (!move) break;
    s = playCard(s, PLAYER, move.cardId, move.pileId);
  }
  if (!w || forkStep === null) return { seed, eligible: false, forkStep: null, windowL: null, first: null, scores: null, wins: null, windowCards: null, interrupted: null };
  const fork = s;
  const cont = continuation();
  // Branch A: the continuation's own first move, then the continuation.
  const firstMove = cont(fork);
  const firstCard = firstMove ? fork.players[0]!.hand.find((h) => h.id === firstMove.cardId) : undefined;
  const a = firstMove ? finish(playCard(fork, PLAYER, firstMove.cardId, firstMove.pileId), cont) : finish(fork, cont);
  // Branch B: the opener only, then the continuation.
  const op = opener(fork, w);
  const bStart = op ? playCard(fork, PLAYER, op.cardId, op.pileId) : fork;
  const b = finish(bStart, cont);
  // Branch C: the full window sequence, then the continuation.
  const seq = forcedSequence(fork, w);
  const c = finish(seq.state, cont);
  const isWindow = !!firstCard && firstCard.value > w.L && firstCard.value < w.L + 10 && firstMove!.pileId === w.pileId;
  return {
    seed, eligible: true, forkStep, windowL: w.L,
    first: { move: firstCard ? `${firstCard.value} to pile ${firstMove!.pileId}` : null, isWindow },
    scores: { A: scoreGame(a), B: scoreGame(b), C: scoreGame(c) },
    wins: { A: a.outcome === 'won', B: b.outcome === 'won', C: c.outcome === 'won' },
    windowCards: seq.windowCards, interrupted: seq.interrupted
  };
}

// Checks that must pass before any result is read. Each prints PASS or FAIL.
export function checks(): boolean {
  let ok = true;
  const report = (name: string, pass: boolean, detail = ''): void => { ok = ok && pass; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); };
  const hint = loadNet('hint.json');
  // 1. Leak check: changing the hidden draw values must not change the deployed (Tier A) network's logits.
  const deal = newDeal(FRESH_BASE + 1);
  const other = { ...deal, drawPile: [...deal.drawPile].reverse().map((c, i) => ({ id: `r${i}`, value: c.value === 2 ? 99 : c.value })) };
  const logitsOf = (st: GameState): number[] => Array.from(networkLogits(hint, buildNetInput(seenBy(st), { tierB: false, reactionsOn: hint.reactions, pairRule: hint.pairRule })));
  const same = JSON.stringify(logitsOf(deal)) === JSON.stringify(logitsOf(other));
  report('hint network sees no draw-pile values', same);
  // 2. Hand-built window: pile top 40, L 50, window cards 52 and 55, partner 60. Expect pile top 50 after the sequence, with no rejected play.
  const hand: Card[] = [52, 55, 50, 60, 7].map((value) => ({ id: `h${value}`, value }));
  const built: GameState = {
    ...deal, players: [{ id: PLAYER, name: 'P1', hand, isHost: true }],
    foundationPiles: [
      { id: 0, type: 'ascending', topCard: { id: 't40', value: 40 } }, { id: 1, type: 'ascending', topCard: { id: 'u1', value: 1 } },
      { id: 2, type: 'descending', topCard: { id: 'v100', value: 100 } }, { id: 3, type: 'descending', topCard: { id: 'w100', value: 100 } }
    ],
    drawPile: [{ id: 'd70', value: 70 }, { id: 'd80', value: 80 }]
  };
  const w = windowAt(built);
  const seq = w ? forcedSequence(built, w) : null;
  report('window found in hand-built position', w?.L === 50 && w.pileId === 0, JSON.stringify(w));
  report('sequence plays 52, 55, 60, 50 with no rejection', !!seq && seq.interrupted === null && seq.windowCards === 2 && pileTop(seq.state, 0) === 50, seq ? `top ${pileTop(seq.state, 0)}, window ${seq.windowCards}, interrupted ${seq.interrupted}` : 'no window');
  // 3. Scoring: a loss with 3 cards in hand and 10 in the draw pile scores 91 - 3 - 20 = 68 (the official formula, src/simulate.ts).
  report('official loss score', scoreGame({ outcome: 'lost', cardsLeft: 13, drawLeft: 10, cardsTotal: 98, turns: 0, steps: 0 }) === 68);
  // 4. Exact endgame: the solver's line must replay to its own score through the engine, on a deck small enough to solve.
  const small = { ...SETTINGS, minCardValue: 2, maxCardValue: 9, handSize: 3 };
  const smallDeck = shuffleWith(buildDeck(small), seededRandom(FRESH_BASE + 2));
  const sol = solveSolitaire(small, smallDeck);
  let replay: GameState = createStartedGameState({ gameId: 'EXACT', hostId: PLAYER, players: [{ id: PLAYER, name: 'P1' }], settings: small, isSolitaire: true, deck: smallDeck });
  let replayOk = true;
  try { for (const p of sol.plays) replay = playCard(replay, PLAYER, p.cardId, p.pileId); } catch { replayOk = false; }
  const replayScore = scoreGame({ outcome: replay.gamePhase === 'won' ? 'won' : 'lost', cardsLeft: replay.drawPile.length + replay.players[0]!.hand.length, drawLeft: replay.drawPile.length, cardsTotal: 8, turns: 0, steps: 0 });
  report('solver line replays through the engine to its score', replayOk && replayScore === sol.score, `solver ${sol.score}, replay ${replayScore}, plays ${sol.plays.length}`);
  return ok;
}

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

if (process.argv[2] === 'checks') {
  process.exit(checks() ? 0 : 1);
} else if (process.argv[2] === 'run') {
  const deals = Number(arg('deals', '200'));
  const first = Number(arg('first', '0'));
  const stronger = process.argv.includes('--stronger');
  const worlds = Number(arg('worlds', '8'));
  const hint = loadNet('hint.json');
  const pre = networkMover(hint);
  const candidate = loadNet(arg('net', 'hint.json'));
  const continuation = stronger ? (): Mover => networkMover(candidate) : (): Mover => networkMover(hint);
  const results: DealResult[] = [];
  const started = Date.now();
  const base = Number(arg('base', String(FRESH_BASE)));
  for (let i = first; i < first + deals; i += 1) results.push(runDeal(base + i, pre, continuation));
  const elapsed = (Date.now() - started) / 1000;
  const diffs = (k: 'B' | 'C'): number[] => results.map((r) => (r.scores ? r.scores[k] - r.scores.A : 0));
  const summarize = (xs: number[]): string => {
    const n = xs.length; const m = xs.reduce((s, x) => s + x, 0) / n;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, n - 1));
    return `mean ${m.toFixed(3)} (95% ${(m - 1.96 * sd / Math.sqrt(n)).toFixed(3)} to ${(m + 1.96 * sd / Math.sqrt(n)).toFixed(3)}), sd ${sd.toFixed(2)}`;
  };
  const eligible = results.filter((r) => r.eligible);
  const eligibleOnly = (k: 'B' | 'C'): number[] => eligible.map((r) => r.scores![k] - r.scores!.A);
  console.log(`continuation ${stronger ? `search teacher, ${worlds} worlds` : 'deployed hint.json'} | deals ${deals} | eligible ${eligible.length} (${(100 * eligible.length / deals).toFixed(1)}%) | ${elapsed.toFixed(0)} s`);
  console.log(`opener vs A, all deals (zero for ineligible): ${summarize(diffs('B'))}`);
  console.log(`full sequence vs A, all deals: ${summarize(diffs('C'))}`);
  if (eligible.length > 1) {
    console.log(`opener vs A, eligible only: ${summarize(eligibleOnly('B'))}`);
    console.log(`full sequence vs A, eligible only: ${summarize(eligibleOnly('C'))}`);
  }
  const winRate = (k: 'A' | 'B' | 'C'): string => `${(100 * eligible.filter((r) => r.wins![k]).length / Math.max(1, eligible.length)).toFixed(1)}%`;
  console.log(`win rate among eligible: A ${winRate('A')}, B ${winRate('B')}, C ${winRate('C')}`);
  console.log(`interrupted sequences: ${eligible.filter((r) => r.interrupted).length}; A's first move was a window card: ${eligible.filter((r) => r.first?.isWindow).length}`);
  const out = arg('out', '');
  if (out) writeFileSync(out, JSON.stringify({ table: TABLE_ID, base, first, deals, stronger, worlds, results }, null, 1));
} else if (process.argv[2] === 'select') {
  // Validation only: whole games from the deal with each continuation, paired on the same deals. Chooses the search worlds.
  const deals = Number(arg('deals', '200'));
  const base = Number(arg('base', '5000000'));
  const hint = loadNet('hint.json');
  const candidate = loadNet(arg('net', 'hint.json'));
  const rows: Array<{ hint: number; search: number }> = [];
  const started = Date.now();
  for (let i = 0; i < deals; i += 1) {
    const seed = base + i;
    const h = scoreGame(finish(newDeal(seed), networkMover(hint)));
    const sr = scoreGame(finish(newDeal(seed), networkMover(candidate)));
    rows.push({ hint: h, search: sr });
  }
  const d = rows.map((r) => r.search - r.hint);
  const n = d.length; const m = d.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(d.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, n - 1));
  console.log(`validation, ${deals} deals, candidate ${arg('net', 'hint.json')} minus hint: mean ${m.toFixed(3)} (95% ${(m - 1.96 * sd / Math.sqrt(n)).toFixed(3)} to ${(m + 1.96 * sd / Math.sqrt(n)).toFixed(3)}); hint mean ${(rows.reduce((s, r) => s + r.hint, 0) / n).toFixed(2)}, candidate mean ${(rows.reduce((s, r) => s + r.search, 0) / n).toFixed(2)}; ${((Date.now() - started) / 1000).toFixed(0)} s`);
} else {
  console.log('usage: window-experiment.ts checks | run [--deals n] [--first i] [--stronger] [--worlds w] [--out file]');
  process.exit(2);
}
