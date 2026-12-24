import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { unpackLastTen, type LastTenPuzzle } from '@upndown/shared-types';
import {
  countLastTenBackTens, afterLastTenPlay, countLastTenAnswers, isValidPlay, lastTenLegal, lastTenOnTrack, lastTenPlays, lastTenPosition, lastTenSolved, lastTenStranded, lastTenStuck,
  fitLastTenPlays, lastTenEffort, measureLastTen, newLastTen, nudgeLastTen, playLastTen, rankAgreement, restartLastTen, solveLastTen, takeBackLastTen, type LastTenGame
} from '../src/index.js';

const puzzle = unpackLastTen('67.44.23.41.72.90.92.33.37.31.28.82')!;
const run = (game: LastTenGame, plays: string): LastTenGame =>
  plays.split(' ').reduce((g, p) => playLastTen(g, Number(p.slice(1)), p[0] === '+' ? 'up' : 'down')!, game);
const ANSWER = '-23 +92 -33 -31 -41 -37 -28 +82 +72 +90';

// Every answer the plain way: play everything every way, and keep the different pairs of piles.
function answersByHand(start: LastTenPuzzle): Set<string> {
  const found = new Set<string>();
  const visit = (at: LastTenPuzzle, up: number[], down: number[]): void => {
    if (at.stacks.every((s) => s.length === 0)) { found.add(`${up.join()}|${down.join()}`); return; }
    for (const p of lastTenPlays(at)) visit(afterLastTenPlay(at, p), p.pile === 'up' ? [...up, p.card] : up, p.pile === 'down' ? [...down, p.card] : down);
  };
  visit(start, [], []);
  return found;
}

describe('UpNDown Daily rules', () => {
  it('are the game\'s own', () => {
    for (let top = 2; top <= 99; top += 1) {
      for (let value = 2; value <= 99; value += 1) {
        if (value === top) continue;
        const card = { id: 'c-1', value };
        const pile = (type: 'ascending' | 'descending') => ({ id: 0, type, topCard: { id: 'c-0', value: top }, reactions: {} }) as unknown as Parameters<typeof isValidPlay>[1];
        expect(lastTenLegal('up', top, value)).toBe(isValidPlay(card, pile('ascending')));
        expect(lastTenLegal('down', top, value)).toBe(isValidPlay(card, pile('descending')));
      }
    }
  });
});

describe('the solver', () => {
  it('counts plays that only change places once', () => {
    // 60 goes only on Up and 20 only on Down, in either order: one answer.
    expect(countLastTenAnswers({ up: 50, down: 30, stacks: [[60], [20], []] })).toBe(1);
    // 40 goes on either pile: two.
    expect(countLastTenAnswers({ up: 30, down: 50, stacks: [[40], [], []] })).toBe(2);
    expect(countLastTenAnswers({ up: 50, down: 30, stacks: [[39], [], []] })).toBe(0);
  });
  it('agrees with playing everything every way', () => {
    let seed = 7;
    const next = (n: number): number => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const counts = new Set<number>();
    for (let i = 0; i < 150; i += 1) {
      const cards = new Set<number>();
      while (cards.size < 9) cards.add(2 + next(98));
      const [up, down, ...c] = [...cards] as [number, number, ...number[]];
      const p = { up, down, stacks: [c.slice(0, 3), c.slice(3, 5), c.slice(5)] };
      const n = answersByHand(p).size;
      counts.add(n);
      expect(countLastTenAnswers(p)).toBe(n);
      expect(solveLastTen(p) !== null).toBe(n > 0);
    }
    expect(counts.size).toBeGreaterThan(5);
  });
  it('stops counting at the limit', () => {
    expect(countLastTenAnswers({ up: 2, down: 99, stacks: [[10, 20, 30, 40], [50, 60, 70], [80, 90, 95]] }, 2)).toBe(2);
  });
});

describe('playing', () => {
  it('is solved by the answer, with no wrong turns', () => {
    const game = run(newLastTen(puzzle), ANSWER);
    expect(lastTenSolved(game)).toBe(true);
    expect(game.wrong).toEqual(Array(10).fill(0));
  });
  it('refuses a card behind another, and a card the pile does not take', () => {
    expect(playLastTen(newLastTen(puzzle), 41, 'down')).toBeNull();
    expect(playLastTen(newLastTen(puzzle), 92, 'down')).toBeNull();
  });
  it('marks a wrong turn once, against its step, and keeps the mark when it is taken back', () => {
    const lost = run(newLastTen(puzzle), '+92 -33 -31 -28');
    expect(lastTenOnTrack(lost)).toBe(false);
    expect(lost.wrong.reduce((a, b) => a + b, 0)).toBe(1);
    expect(restartLastTen(takeBackLastTen(lost)).wrong).toEqual(lost.wrong);
  });
  it('a nudge takes back to the last right position, and costs one either way', () => {
    const lost = run(newLastTen(puzzle), '+92 -33 -31 -28');
    const back = nudgeLastTen(lost);
    expect(lastTenOnTrack(back)).toBe(true);
    expect(back.plays.length).toBe(lost.wrong.indexOf(1));
    expect(nudgeLastTen(back)).toMatchObject({ nudges: 2, plays: back.plays });
  });
  it('knows when nothing fits, and names only cards that are truly lost', () => {
    const lost = run(newLastTen(puzzle), '+92 -33 -31 -28 -23');
    const at = lastTenPosition(lost);
    const stranded = lastTenStranded(at);
    expect(stranded).toEqual([41, 37]);
    expect(lastTenStuck(newLastTen(puzzle))).toBe(false);
    expect(lastTenStuck(newLastTen({ up: 50, down: 30, stacks: [[39], [], []] }))).toBe(true);
    for (let g = newLastTen(puzzle); !lastTenSolved(g);) {
      expect(lastTenStranded(lastTenPosition(g))).toEqual([]);
      const [play] = solveLastTen(lastTenPosition(g))!;
      g = playLastTen(g, play!.card, play!.pile)!;
    }
  });
});

it('grades a puzzle: a forced one is easier than one that has to be thought about', () => {
  const m = measureLastTen(puzzle)!;
  expect(m.tens).toBe(4);
  expect(m.lookAhead).toBeGreaterThan(0);
  const forced = measureLastTen(unpackLastTen('90.12.91.92.93.94.95.96.97.11.10.9')!)!;
  expect(forced).toMatchObject({ obvious: 1, lookAhead: 0, openingTrap: false });
  expect(m.difficulty).toBeGreaterThan(forced.difficulty);
});

describe('grading by how people did', () => {
  it('tells a hard puzzle from a slow player', () => {
    // The slow player had only the easy puzzle and one other; the quick one had the hard one. Raw times would put them the wrong way round.
    const play = (player: string, no: number, seconds: number, checks = 0) => ({ player, no, seconds, backs: 0, checks });
    const plays = [
      ...Array.from({ length: 12 }, (_, i) => [play(`quick${i}`, 1, 20), play(`quick${i}`, 2, 60), play(`quick${i}`, 3, 30)]).flat(),
      ...Array.from({ length: 30 }, (_, i) => [play(`slow${i}`, 1, 100), play(`slow${i}`, 3, 150)]).flat()
    ];
    const { players, measured } = fitLastTenPlays(plays);
    expect(players).toBe(42);
    expect(measured.get(1)!.medianSeconds).toBeGreaterThan(measured.get(2)!.medianSeconds);
    expect(measured.get(2)!.measured).toBeGreaterThan(measured.get(3)!.measured);
    expect(measured.get(3)!.measured).toBeGreaterThan(measured.get(1)!.measured);
    expect(fitLastTenPlays([])).toEqual({ players: 0, measured: new Map() });
  });
  it('counts help as trouble, and compares orders', () => {
    expect(lastTenEffort({ seconds: 60, backs: 2, checks: 1 })).toBeGreaterThan(lastTenEffort({ seconds: 60, backs: 0, checks: 0 }));
    expect(rankAgreement([1, 2, 3, 4], [10, 20, 30, 99])).toBeCloseTo(1);
    expect(rankAgreement([1, 2, 3, 4], [4, 3, 2, 1])).toBeCloseTo(-1);
  });
  it('counts what is taken back, but not when there is nothing to take back', () => {
    const start = newLastTen(unpackLastTen('67.44.23.41.72.90.92.33.37.31.28.82')!);
    expect(takeBackLastTen(start).backs).toBe(0);
    expect(restartLastTen(takeBackLastTen(playLastTen(playLastTen(start, 23, 'down')!, 92, 'up')!)).backs).toBe(2);
  });
});

describe('the puzzles in the repository', () => {
  const file = new URL('../puzzles/last-ten-open.txt', import.meta.url);
  it.skipIf(!existsSync(file))('have one answer each, run in order, and never need more than four plays of looking ahead', () => {
    const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => l.split(' '));
    // These can be read by anyone, so no day is ever added before it has come.
    expect(lines).toHaveLength(17);
    lines.forEach(([no, packed], i) => {
      const p = unpackLastTen(packed!)!;
      expect(Number(no)).toBe(i + 1);
      expect(countLastTenAnswers(p, 2)).toBe(1);
      const m = measureLastTen(p)!;
      expect(m.lookAhead).toBeLessThanOrEqual(4);
      expect(m.openingLookAhead).toBeLessThanOrEqual(i % 7 < 2 ? 0 : 2);
      expect(m.obvious).toBeLessThan(1);
    });
  });
});

it('counts the special plays of an answer', () => {
  // 20 up, then 10 is exactly ten back, then 30.
  expect(countLastTenBackTens({ up: 15, down: 5, stacks: [[20, 10], [30], []] })).toBe(1);
  expect(countLastTenBackTens({ up: 1, down: 100, stacks: [[2, 3], [], []] })).toBe(0);
});
