import { z } from 'zod';
import { dailyDateOf, dailyDayNumber } from './daily.js';

// Last Ten: the daily puzzle. Ten cards in three short stacks, all face up, one Up pile and one Down pile. Only the front card
// of a stack can be played, and all ten must be. Every puzzle has exactly one answer: which cards go on each pile, in what
// order. Puzzle 1 is LAST_TEN_EPOCH's, and there is one a day (UTC, like the Daily Deal).
export const LAST_TEN_EPOCH = '2026-12-21';
export const LAST_TEN_CARDS = 10;
export const LAST_TEN_STACKS = [4, 3, 3] as const;

export interface LastTenPuzzle {
  /** The card showing on the Up pile. */
  up: number;
  /** The card showing on the Down pile. */
  down: number;
  /** Three stacks of 4, 3 and 3 cards, front card first. */
  stacks: readonly (readonly number[])[];
}
export interface LastTenDay extends LastTenPuzzle {
  /** 1 for LAST_TEN_EPOCH's puzzle, then one a day. */
  no: number;
  date: string;
  /** 1 (gentle) to 5 (hard), predicted. */
  grade: number;
}

const DAY_MS = 86_400_000;
const EPOCH_DAY = dailyDayNumber(LAST_TEN_EPOCH)!;

// The puzzle number of a date; null for something that is not a date, or a date before the first puzzle.
export function lastTenNumber(date: string): number | null {
  const day = dailyDayNumber(date);
  return day === null || day < EPOCH_DAY ? null : day - EPOCH_DAY + 1;
}
export const lastTenDate = (no: number): string => dailyDateOf(Date.parse(`${LAST_TEN_EPOCH}T00:00:00Z`) + (no - 1) * DAY_MS);

// Easiest on Monday, hardest on Sunday.
export const LAST_TEN_WEEK_GRADES = [1, 2, 2, 3, 4, 4, 5] as const;
export const lastTenGrade = (no: number): number => LAST_TEN_WEEK_GRADES[(no - 1) % 7]!;

// One puzzle as text: "67.44.23.41.72.90.92.33.37.31.28.82" (Up top, Down top, then the stacks in order, front card first).
export const packLastTen = (p: LastTenPuzzle): string => [p.up, p.down, ...p.stacks.flat()].join('.');
export function unpackLastTen(text: string): LastTenPuzzle | null {
  if (!/^\d{1,2}(\.\d{1,2}){11}$/.test(text)) return null;
  const n = text.split('.').map(Number);
  if (!n.every((v) => v >= 2 && v <= 99) || new Set(n).size !== n.length) return null;
  let at = 2;
  return { up: n[0]!, down: n[1]!, stacks: LAST_TEN_STACKS.map((size) => n.slice(at, (at += size))) };
}

// ---- A finished puzzle, small enough to live in a link ----
export interface LastTenResult {
  no: number;
  seconds: number;
  /** For each of the ten steps, how many times a play there led off the one answer. */
  wrong: readonly number[];
  /** How many times the player pressed Check, which undoes any wrong plays. */
  nudges: number;
}
export const LAST_TEN_MAX_SECONDS = 5999;
const cap = (value: number, max: number): number => Math.max(0, Math.min(max, Math.floor(value)));

// "12-102-0010020000-0": puzzle, seconds, wrong turns at each step (9 means nine or more), nudges. It names nobody.
export const packLastTenResult = (r: LastTenResult): string =>
  [r.no, cap(r.seconds, LAST_TEN_MAX_SECONDS), r.wrong.map((w) => cap(w, 9)).join(''), cap(r.nudges, 9)].join('-');
export function unpackLastTenResult(code: string): LastTenResult | null {
  const m = /^([1-9]\d{0,4})-(\d{1,4})-(\d{10})-(\d)$/.exec(code);
  if (!m || Number(m[2]) > LAST_TEN_MAX_SECONDS) return null;
  return { no: Number(m[1]), seconds: Number(m[2]), wrong: [...m[3]!].map(Number), nudges: Number(m[4]) };
}
export const lastTenWrongTurns = (r: LastTenResult): number => r.wrong.reduce((sum, w) => sum + w, 0);
export const lastTenClock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
export function lastTenVerdict(r: LastTenResult): string {
  const turns = lastTenWrongTurns(r);
  if (r.nudges > 0) return `Solved with ${r.nudges === 1 ? 'a check' : `${r.nudges} checks`}`;
  return turns === 0 ? 'Not one wrong turn' : `${turns} wrong turn${turns === 1 ? '' : 's'}`;
}

// ---- Anonymous counting: totals only, never who ----
export const LAST_TEN_EVENTS = ['start', 'finish', 'share', 'visit', 'nextDay', 'nextWeek'] as const;
export type LastTenEvent = (typeof LAST_TEN_EVENTS)[number];
export const LAST_TEN_PLACES = ['site', 'embed', 'reddit'] as const;
export type LastTenPlace = (typeof LAST_TEN_PLACES)[number];
export const lastTenCountSchema = z.object({
  event: z.enum(LAST_TEN_EVENTS),
  place: z.enum(LAST_TEN_PLACES),
  no: z.number().int().min(1).max(99_999),
  /** With 'finish' only. */
  seconds: z.number().int().min(0).max(LAST_TEN_MAX_SECONDS).optional()
}).strict();
export type LastTenCount = z.infer<typeof lastTenCountSchema>;
