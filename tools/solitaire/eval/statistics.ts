import { wilsonInterval } from '../../../packages/engine/src/index.js';
import type { GameResult } from './lib.js';

export { wilsonInterval };

// Exact two-sided McNemar test: `b` deals only A won, `c` deals only B won. The engine's version switches to a normal
// approximation above 1,000 such deals; 10,000 sealed deals can pass that, so this one is exact at any size.
export function exactMcNemar(b: number, c: number): number {
  const n = b + c;
  if (n === 0) return 1;
  const logs: number[] = [];
  let log = -n * Math.LN2;
  for (let i = 0; i <= Math.min(b, c); i += 1) {
    logs.push(log);
    log += Math.log(n - i) - Math.log(i + 1);
  }
  const top = Math.max(...logs);
  return Math.min(1, 2 * Math.exp(top) * logs.reduce((sum, l) => sum + Math.exp(l - top), 0));
}

export interface PlayerSummary {
  games: number; wins: number; rate: number; low: number; high: number; cardsLeft: number; msPerMove: number; maxMs: number; msPerGame: number;
  faults: Record<string, number>;
}

export function summarise(rows: readonly GameResult[]): PlayerSummary {
  const n = rows.length;
  const wins = rows.filter((r) => r.won).length;
  const [low, high] = wilsonInterval(wins, n);
  const sum = (f: (r: GameResult) => number): number => rows.reduce((s, r) => s + f(r), 0);
  const faults: Record<string, number> = {};
  for (const r of rows) if (r.fault) faults[r.fault] = (faults[r.fault] ?? 0) + 1;
  return {
    games: n, wins, rate: wins / Math.max(1, n), low, high, cardsLeft: sum((r) => r.cardsLeft) / Math.max(1, n),
    msPerMove: sum((r) => r.ms) / Math.max(1, sum((r) => r.moves)), maxMs: rows.reduce((m, r) => Math.max(m, r.maxMs), 0), msPerGame: sum((r) => r.ms) / Math.max(1, n), faults
  };
}

export interface PairSummary { both: number; onlyA: number; onlyB: number; neither: number; p: number; diff: number; low: number; high: number }

// `a` and `b` hold the two players' results on the same deals, in the same order. The interval for the difference in win rate
// is the usual paired (Wald) one.
export function comparePair(a: readonly GameResult[], b: readonly GameResult[]): PairSummary {
  if (a.length !== b.length) throw new Error('Paired results must cover the same deals');
  let both = 0, onlyA = 0, onlyB = 0, neither = 0;
  a.forEach((r, i) => {
    if (r.won && b[i]!.won) both += 1;
    else if (r.won) onlyA += 1;
    else if (b[i]!.won) onlyB += 1;
    else neither += 1;
  });
  const n = Math.max(1, a.length);
  const diff = (onlyA - onlyB) / n;
  const half = (1.959964 * Math.sqrt(Math.max(0, onlyA + onlyB - (onlyA - onlyB) ** 2 / n))) / n;
  return { both, onlyA, onlyB, neither, p: exactMcNemar(onlyA, onlyB), diff, low: diff - half, high: diff + half };
}
