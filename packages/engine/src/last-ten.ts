import type { LastTenPuzzle, LastTenResult } from '@upndown/shared-types';

// UpNDown Daily's rules, its solver and its play. Two answers are the same answer when the same cards go on the same piles in the
// same order; in which order the two piles are attended to does not matter, except that a card must reach the front of its
// stack before it is played.
export type LastTenPile = 'up' | 'down';
export const LAST_TEN_PILES = ['up', 'down'] as const;
export interface LastTenPlay { card: number; pile: LastTenPile }

// The game's own rule (rules.ts): onward in the pile's direction, or exactly ten back.
export function lastTenLegal(pile: LastTenPile, top: number, card: number): boolean {
  return pile === 'up' ? card > top || card === top - 10 : card < top || card === top + 10;
}
export const lastTenIsBackTen = (pile: LastTenPile, top: number, card: number): boolean => (pile === 'up' ? card === top - 10 : card === top + 10);

export const lastTenCardsLeft = (p: LastTenPuzzle): number => p.stacks.reduce((n, stack) => n + stack.length, 0);

// Every legal play in a position. The puzzle type doubles as a position: what shows on the piles and what is left in the stacks.
export function lastTenPlays(at: LastTenPuzzle): LastTenPlay[] {
  return at.stacks.flatMap((stack) => (stack.length === 0 ? [] : LAST_TEN_PILES
    .filter((pile) => lastTenLegal(pile, at[pile], stack[0]!))
    .map((pile) => ({ card: stack[0]!, pile }))));
}
export function afterLastTenPlay(at: LastTenPuzzle, { card, pile }: LastTenPlay): LastTenPuzzle {
  return { ...at, [pile]: card, stacks: at.stacks.map((stack) => (stack[0] === card ? stack.slice(1) : stack)) };
}

// How many different answers a position has, counting no further than `limit`. Plays on different piles by different cards can
// change places, so each answer would be met many times over; a play already tried here is skipped below its later siblings
// until something it does not commute with is played (sleep sets), which meets each answer exactly once.
export function countLastTenAnswers(start: LastTenPuzzle, limit = Infinity): number {
  let found = 0;
  const visit = (at: LastTenPuzzle, left: number, asleep: readonly LastTenPlay[]): void => {
    if (left === 0) { found += 1; return; }
    let done = asleep;
    for (const play of lastTenPlays(at)) {
      if (done.some((d) => d.card === play.card && d.pile === play.pile)) continue;
      visit(afterLastTenPlay(at, play), left - 1, done.filter((d) => d.card !== play.card && d.pile !== play.pile));
      if (found >= limit) return;
      done = [...done, play];
    }
  };
  visit(start, lastTenCardsLeft(start), []);
  return found;
}

const keyOf = (at: LastTenPuzzle): string => `${at.up}.${at.down}.${at.stacks.map((s) => s.length).join('')}`;

// One full run of plays that clears the position, or null when there is none.
export function solveLastTen(start: LastTenPuzzle): LastTenPlay[] | null {
  const dead = new Set<string>();
  const solve = (at: LastTenPuzzle, left: number): LastTenPlay[] | null => {
    if (left === 0) return [];
    const key = keyOf(at);
    if (dead.has(key)) return null;
    for (const play of lastTenPlays(at)) {
      const rest = solve(afterLastTenPlay(at, play), left - 1);
      if (rest) return [play, ...rest];
    }
    dead.add(key);
    return null;
  };
  return solve(start, lastTenCardsLeft(start));
}

// How many plays of the answer are 10-backs, the special plays.
export function countLastTenBackTens(start: LastTenPuzzle): number {
  let at = start;
  return (solveLastTen(start) ?? []).filter((play) => {
    const special = lastTenIsBackTen(play.pile, at[play.pile], play.card);
    at = afterLastTenPlay(at, play);
    return special;
  }).length;
}

// The cards left that have no way at all onto either pile any more, even by way of the other cards left and even if the stacks
// let them come out in any order. Never wrong about a card it names, so the board can say so; a lost position may name none.
export function lastTenStranded(at: LastTenPuzzle): number[] {
  const left = at.stacks.flat();
  const reached = new Set<number>();
  for (const pile of LAST_TEN_PILES) {
    const seen = new Set<number>();
    const queue = [at[pile]];
    for (let top = queue.pop(); top !== undefined; top = queue.pop()) {
      for (const card of left) {
        if (seen.has(card) || !lastTenLegal(pile, top, card)) continue;
        seen.add(card);
        reached.add(card);
        queue.push(card);
      }
    }
  }
  return left.filter((card) => !reached.has(card));
}

// ---- Playing it ----
export interface LastTenGame {
  puzzle: LastTenPuzzle;
  plays: readonly LastTenPlay[];
  /** Wrong turns made at each step so far. Taking a play back does not remove its mark. */
  wrong: readonly number[];
  nudges: number;
  /** How many times plays were taken back, starting over included. */
  backs: number;
}

export const newLastTen = (puzzle: LastTenPuzzle): LastTenGame => ({ puzzle, plays: [], wrong: Array.from({ length: lastTenCardsLeft(puzzle) }, () => 0), nudges: 0, backs: 0 });
export const lastTenPosition = (game: LastTenGame): LastTenPuzzle => game.plays.reduce(afterLastTenPlay, game.puzzle);
export const lastTenSolved = (game: LastTenGame): boolean => game.plays.length === game.wrong.length;
export const lastTenOnTrack = (game: LastTenGame): boolean => solveLastTen(lastTenPosition(game)) !== null;
export const lastTenStuck = (game: LastTenGame): boolean => !lastTenSolved(game) && lastTenPlays(lastTenPosition(game)).length === 0;

// The game after this play, or null when it is not legal. A play that leaves the one answer is marked against its step.
export function playLastTen(game: LastTenGame, card: number, pile: LastTenPile): LastTenGame | null {
  if (!lastTenPlays(lastTenPosition(game)).some((p) => p.card === card && p.pile === pile)) return null;
  const after = { ...game, plays: [...game.plays, { card, pile }] };
  const step = game.plays.length;
  const wrongTurn = lastTenOnTrack(game) && !lastTenOnTrack(after);
  return wrongTurn ? { ...after, wrong: game.wrong.map((w, i) => (i === step ? w + 1 : w)) } : after;
}
// With nothing played there is nothing to take back, and it does not count.
const takenBackTo = (game: LastTenGame, plays: readonly LastTenPlay[]): LastTenGame => (game.plays.length === 0 ? game : { ...game, plays, backs: game.backs + 1 });
export const takeBackLastTen = (game: LastTenGame): LastTenGame => takenBackTo(game, game.plays.slice(0, -1));
export const restartLastTen = (game: LastTenGame): LastTenGame => takenBackTo(game, []);

// Takes back every play since the first wrong turn. Costs a nudge even when nothing was wrong: being told so is help too.
export function nudgeLastTen(game: LastTenGame): LastTenGame {
  let back = { ...game, nudges: game.nudges + 1 };
  while (!lastTenOnTrack(back)) back = { ...back, plays: back.plays.slice(0, -1) };
  return back;
}
export const lastTenResult = (game: LastTenGame, no: number, seconds: number): LastTenResult => ({ no, seconds, wrong: game.wrong, nudges: game.nudges });
