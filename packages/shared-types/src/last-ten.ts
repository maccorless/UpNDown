import { z } from 'zod';
import { dailyDateOf, dailyDayNumber } from './daily.js';

// UpNDown Daily: the daily puzzle. Ten cards in three short stacks, all face up, one Up pile and one Down pile. Only the front card
// of a stack can be played, and all ten must be. Every puzzle has exactly one answer: which cards go on each pile, in what
// order. Puzzle 1 is LAST_TEN_EPOCH's, and there is one a day, from midnight in Chicago (the Daily Deal goes by UTC).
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

// The day changes at midnight in Chicago, summer time included. `date` strings are that day's date.
const CHICAGO = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' });
export function lastTenDayOf(ms: number): string {
  const part = Object.fromEntries(CHICAGO.formatToParts(ms).map(({ type, value }) => [type, value]));
  return `${part.year}-${part.month}-${part.day}`;
}
/** The number of the puzzle of the day; 0 before the first. */
export const lastTenToday = (ms: number): number => lastTenNumber(lastTenDayOf(ms)) ?? 0;
/** When puzzle `no` becomes the puzzle of the day. Chicago is five or six hours behind UTC, and its clocks never change at midnight. */
export function lastTenOpens(no: number): number {
  const date = lastTenDate(no);
  const summer = Date.parse(`${date}T05:00:00Z`);
  return lastTenDayOf(summer) === date ? summer : summer + 3_600_000;
}

// Easiest on Monday, hardest on Sunday.
export const LAST_TEN_WEEK_GRADES = [1, 2, 2, 3, 4, 4, 5] as const;
export const lastTenGrade = (no: number): number => LAST_TEN_WEEK_GRADES[(no - 1) % 7]!;

// The board on every picture and preview: never a day's own, which somebody could work out before starting the clock.
export const LAST_TEN_SAMPLE: LastTenPuzzle = { up: 1, down: 100, stacks: [[2, 3, 4, 5], [6, 7, 8], [9, 10, 11]] };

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

// ---- Plays: what the server keeps of one player at one puzzle ----
// `player` is a random number the browser made up for itself. It says that two plays came from the same browser, never whose.
const steps = z.array(z.number().int().min(0).max(9999)).length(LAST_TEN_CARDS);
export const lastTenStartSchema = z.object({
  player: z.string().uuid(),
  no: z.number().int().min(1).max(99_999),
  place: z.enum(['site', 'embed']),
  /** Begun before the server was told (an earlier version, or offline): it cannot be timed for the board. */
  begun: z.boolean()
}).strict();
export const lastTenFinishSchema = z.object({
  player: z.string().uuid(),
  no: z.number().int().min(1).max(99_999),
  /** By the player's own clock, which stops while the page is out of view. */
  seconds: z.number().int().min(0).max(1_000_000),
  /** The ten plays that solved it, as "23d" or "92u". */
  plays: z.array(z.string().regex(/^\d{1,2}[ud]$/)).length(LAST_TEN_CARDS),
  wrong: steps,
  backs: z.number().int().min(0).max(9999),
  checks: z.number().int().min(0).max(9999)
}).strict();
export type LastTenStart = z.infer<typeof lastTenStartSchema>;
export type LastTenFinish = z.infer<typeof lastTenFinishSchema>;

/** A finished puzzle as the calendar shows it: a result code, times taken back, and whether it was played after its day. */
export const lastTenPastSchema = z.object({ code: z.string().max(40), backs: z.number().int().min(0).max(9999), late: z.boolean() }).strict();
export type LastTenPast = z.infer<typeof lastTenPastSchema>;
export const lastTenAccountSchema = z.object({ player: z.string().uuid(), results: z.array(lastTenPastSchema).max(400) }).strict();

/** Why a play is not on the day's board. 'help': a card was taken back or Check was used. */
export type LastTenBar = 'help' | 'address' | 'again' | 'late' | 'begun' | 'quick';
export interface LastTenBoard {
  no: number;
  /** The five fastest without help. No name: a guest. */
  top: Array<{ place: number; name: string | null; seconds: number; me: boolean }>;
  /** How many have solved it, with or without help. */
  solved: number;
  /** The player asking, if they have solved it: their place, or why they have none. `would`: the place a first play without help
   *  would have had, made after the day was over. */
  mine: { place: number; seconds: number } | { bar: LastTenBar; would?: number } | null;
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
