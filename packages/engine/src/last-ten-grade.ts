import type { LastTenPuzzle } from '@upndown/shared-types';
import { afterLastTenPlay, lastTenCardsLeft, lastTenIsBackTen, lastTenPlays, lastTenStranded, solveLastTen, type LastTenPlay } from './last-ten.js';

// How hard and how good a UpNDown Daily puzzle is likely to be. Nothing is hidden, so a play is right or wrong; what makes it hard is
// how far ahead you must look to see which. Added to that are two made-up players who try the puzzle once and prefer the closest
// card (a backward 10 counts as the closest of all): the quick one looks no further, the careful one never strands a card. A
// prediction: real solving times are the test of it.
export interface LastTenMeasure {
  answer: LastTenPlay[];
  /** Chance of a player who always takes the closest card (ties by coin) finishing. */
  obvious: number;
  quick: number;
  careful: number;
  /** Higher is harder. */
  difficulty: number;
  /** Backward 10s in the answer. */
  tens: number;
  /** Whether every closest first play is wrong. */
  openingTrap: boolean;
  /** When it is: the most plays that can follow before the board shows it. */
  openingLookAhead: number;
  /** Positions on the way to the answer where a backward 10 is there to be taken and is wrong. */
  falseTens: number;
  /** Share of positions on the way where every closest play is wrong. */
  trapShare: number;
  /** The most plays that can follow a wrong one, on the way to the answer, before the board shows it was wrong. */
  lookAhead: number;
  /** The same, on average over the wrong plays there are to make. */
  meanLookAhead: number;
  /** Share of positions on the way with a wrong play that is not shown to be wrong at once: the ones that need thought. */
  thought: number;
}

const REACH = 12;
const distance = (at: LastTenPuzzle, { card, pile }: LastTenPlay): number => Math.max(0, pile === 'up' ? card - at.up : at.down - card);
const keyOf = (at: LastTenPuzzle): string => `${at.up}.${at.down}.${at.stacks.map((s) => s.length).join('')}`;

const strands = (at: LastTenPuzzle): boolean => lastTenStranded(at).length > 0;

// How many more plays can be made from a lost position with nothing looking wrong: no card stranded and something to play.
function hidden(at: LastTenPuzzle, memo: Map<string, number>): number {
  const key = keyOf(at);
  const known = memo.get(key);
  if (known !== undefined) return known;
  const depth = strands(at) ? 0 : Math.max(0, ...lastTenPlays(at).map((play) => {
    const next = afterLastTenPlay(at, play);
    return strands(next) ? 0 : 1 + hidden(next, memo);
  }));
  memo.set(key, depth);
  return depth;
}

// The most plays, counting from this lost position, before the board shows it is lost.
const shownAfter = (at: LastTenPuzzle, memo: Map<string, number>): number => (strands(at) ? 0 : 1 + hidden(at, memo));

function chance(start: LastTenPuzzle, reach: number, careful: boolean): number {
  const memo = new Map<string, number>();
  const from = (at: LastTenPuzzle): number => {
    if (lastTenCardsLeft(at) === 0) return 1;
    const key = keyOf(at);
    const known = memo.get(key);
    if (known !== undefined) return known;
    const options = lastTenPlays(at)
      .map((play) => ({ next: afterLastTenPlay(at, play), d: distance(at, play) }))
      .filter(({ next }) => !careful || !strands(next));
    const closest = Math.min(...options.map((o) => o.d));
    let weights = 0;
    let wins = 0;
    for (const { next, d } of options) {
      const weight = reach === 0 ? Number(d === closest) : Math.exp((closest - d) / reach);
      if (weight === 0) continue;
      weights += weight;
      wins += weight * from(next);
    }
    const result = weights > 0 ? wins / weights : 0;
    memo.set(key, result);
    return result;
  };
  return from(start);
}

export function measureLastTen(puzzle: LastTenPuzzle): LastTenMeasure | null {
  const answer = solveLastTen(puzzle);
  if (!answer) return null;
  let at = puzzle;
  let tens = 0;
  for (const play of answer) {
    if (lastTenIsBackTen(play.pile, at[play.pile], play.card)) tens += 1;
    at = afterLastTenPlay(at, play);
  }

  // Every position from which the puzzle can still be solved.
  let positions = 0;
  let traps = 0;
  let falseTens = 0;
  let openingTrap = false;
  let openingLookAhead = 0;
  let thought = 0;
  const wrongDepths: number[] = [];
  const memo = new Map<string, number>();
  const seen = new Set<string>([keyOf(puzzle)]);
  const queue = [puzzle];
  for (let here = queue.pop(); here; here = queue.pop()) {
    const options = lastTenPlays(here).map((play) => {
      const next = afterLastTenPlay(here!, play);
      return { play, next, d: distance(here!, play), right: solveLastTen(next) !== null };
    });
    if (options.length === 0) continue;
    positions += 1;
    const closest = Math.min(...options.map((o) => o.d));
    if (options.every((o) => o.d > closest || !o.right)) {
      traps += 1;
      if (here === puzzle) {
        openingTrap = true;
        openingLookAhead = Math.max(...options.filter((o) => o.d === closest).map((o) => shownAfter(o.next, memo)));
      }
    }
    const depths = options.filter((o) => !o.right).map((o) => shownAfter(o.next, memo));
    wrongDepths.push(...depths);
    if (depths.some((d) => d > 0)) thought += 1;
    if (options.some((o) => !o.right && lastTenIsBackTen(o.play.pile, here![o.play.pile], o.play.card))) falseTens += 1;
    for (const { next, right } of options) {
      const key = keyOf(next);
      if (!right || seen.has(key)) continue;
      seen.add(key);
      queue.push(next);
    }
  }
  const meanLookAhead = wrongDepths.reduce((a, b) => a + b, 0) / Math.max(1, wrongDepths.length);
  const quick = chance(puzzle, REACH, false);
  const careful = chance(puzzle, REACH, true);
  return {
    answer, quick, careful, tens, openingTrap, openingLookAhead, falseTens,
    obvious: chance(puzzle, 0, false),
    difficulty: meanLookAhead - 0.5 * Math.log(careful) - 0.15 * Math.log(quick),
    trapShare: traps / positions,
    lookAhead: Math.max(0, ...wrongDepths),
    meanLookAhead,
    thought: thought / positions
  };
}

// ---- Grading by how people really do ----
export interface LastTenPlayed { player: string; no: number; seconds: number; backs: number; checks: number }

// What a solved puzzle cost one player. Time counts by ratio (twice as long is as much more at any speed); help is trouble too.
export const lastTenEffort = (p: Pick<LastTenPlayed, 'seconds' | 'backs' | 'checks'>): number =>
  Math.log(Math.max(1, p.seconds)) + 0.1 * Math.min(p.backs, 10) + 0.3 * Math.min(p.checks, 5);

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** Spearman's rank correlation: how far two lists put the same things in the same order. */
export function rankAgreement(a: readonly number[], b: readonly number[]): number {
  const ranks = (values: readonly number[]): number[] => values.map((v) => values.filter((w) => w < v).length + (values.filter((w) => w === v).length - 1) / 2);
  const [x, y] = [ranks(a), ranks(b)];
  const middle = (a.length - 1) / 2;
  const together = (p: number[], q: number[]): number => p.reduce((sum, v, i) => sum + (v - middle) * (q[i]! - middle), 0);
  return together(x, y) / Math.max(1e-9, Math.sqrt(together(x, x) * together(y, y)));
}

// How hard each puzzle proved, apart from who played it: a quick player's puzzle is not an easy puzzle. Each effort is taken as
// the average, plus the player, plus the puzzle, and the parts are fitted in turn. Few plays are pulled towards 0, the average.
export function fitLastTenPlays(plays: readonly LastTenPlayed[]): { players: number; measured: Map<number, { measured: number; medianSeconds: number }> } {
  // How far few plays are pulled: players differ a lot in speed, puzzles much less than one play does from the next.
  const PLAYER_PULL = 1;
  const PUZZLE_PULL = 5;
  const byPlayer = new Map<string, number[]>();
  const byPuzzle = new Map<number, number[]>();
  plays.forEach((p, i) => {
    if (!byPlayer.get(p.player)?.push(i)) byPlayer.set(p.player, [i]);
    if (!byPuzzle.get(p.no)?.push(i)) byPuzzle.set(p.no, [i]);
  });
  const effort = plays.map(lastTenEffort);
  const average = effort.reduce((a, b) => a + b, 0) / Math.max(1, plays.length);
  const player = new Map<string, number>();
  const puzzle = new Map<number, number>();
  for (let round = 0; round < 30; round += 1) {
    for (const [id, at] of byPlayer) player.set(id, at.reduce((sum, i) => sum + effort[i]! - average - (puzzle.get(plays[i]!.no) ?? 0), 0) / (at.length + PLAYER_PULL));
    for (const [no, at] of byPuzzle) puzzle.set(no, at.reduce((sum, i) => sum + effort[i]! - average - (player.get(plays[i]!.player) ?? 0), 0) / (at.length + PUZZLE_PULL));
  }
  return { players: byPlayer.size, measured: new Map([...byPuzzle].map(([no, at]) => [no, { measured: puzzle.get(no)!, medianSeconds: median(at.map((i) => plays[i]!.seconds)) }])) };
}
