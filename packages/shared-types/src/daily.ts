import { z } from 'zod';
import { CHEAT_KINDS, normalSolitaireSettings, type CheatLimits, type GameSettings } from './game-types.js';

// The Daily Deal: one solitaire deal a day, the same for everyone. Days are UTC dates, numbered from DAILY_EPOCH, and a day's
// number is its seed, so any day's deal can be dealt again.
export const DAILY_EPOCH = '2026-01-01';
const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// The first day played with a hand of 8. The days before it keep the hand of 7 they were played with, so they can still be replayed.
export const DAILY_HAND_OF_EIGHT = '2026-12-25';

// The day's settings: Normal solitaire, with undo and every cheat off. Dates written this way sort as text.
export const dailyDealSettings = (date: string): GameSettings => ({
  ...normalSolitaireSettings,
  handSize: date < DAILY_HAND_OF_EIGHT ? 7 : 8,
  allowUndo: false,
  allowCardLookup: false,
  cheatLimits: { ...(Object.fromEntries(CHEAT_KINDS.map((kind) => [kind, 'off'])) as CheatLimits), undo: 'off' }
});

export const dailyDateOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

// The day's number (DAILY_EPOCH is 0), or null for a string that is not a real date.
export function dailyDayNumber(date: string): number | null {
  if (!DATE.test(date)) return null;
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(ms) || dailyDateOf(ms) !== date) return null;
  return Math.round((ms - Date.parse(`${DAILY_EPOCH}T00:00:00Z`)) / DAY_MS);
}

// "21 Dec", for the landing card and the shared result.
export function dailyLabel(date: string): string {
  const ms = Date.parse(`${date}T00:00:00Z`);
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

// A Daily Deal game's run id carries its date, so a resumed game is still known as the day's deal.
export const dailyRunId = (date: string): string => `daily-${date}`;
export const dailyDateOfRun = (runId: string | null | undefined): string | null => {
  const match = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(runId ?? '');
  return match && dailyDayNumber(match[1]!) !== null ? match[1]! : null;
};

// How a day's scores spread, without names: bin i holds scores 10i to 10i+9 for i < 10, and bin 10 holds the wins (100).
export const DAILY_BINS = 11;
export const dailyBinOf = (score: number): number => (score >= 100 ? 10 : Math.max(0, Math.min(9, Math.floor(score / 10))));

// The share of the spread a score beats, 0 to 1: everyone in a lower bin, and half of the others in the same bin (the bin does
// not say which of them scored less). A win beats no other win. Null when nobody is counted yet.
export function dailyShareBeaten(spread: readonly number[], score: number): number | null {
  const total = spread.reduce((sum, n) => sum + n, 0);
  if (total === 0) return null;
  const bin = dailyBinOf(score);
  const below = spread.slice(0, bin).reduce((sum, n) => sum + n, 0);
  const same = bin === 10 ? 0 : (spread[bin] ?? 0) / 2;
  return Math.min(1, (below + same) / total);
}

// A day's game is sent as its card plays, in order ([card id, pile id]); the server replays them on the day's deck and works
// out the score itself, so a score cannot be made up. (In solitaire, ending a turn changes nothing, so plays are all there is.)
export const DAILY_MAX_PLAYS = 120;
export const dailyPlaySchema = z.tuple([z.string().regex(/^(c-\d{1,3}|w-\d)$/), z.number().int().min(0).max(3)]);
export const dailyResultPayloadSchema = z.object({
  date: z.string().regex(DATE).refine((date) => dailyDayNumber(date) !== null, 'not a date'),
  plays: z.array(dailyPlaySchema).max(DAILY_MAX_PLAYS)
}).strict();
export type DailyResultPayload = z.infer<typeof dailyResultPayloadSchema>;

export const dailySpreadSchema = z.object({ date: z.string(), spread: z.array(z.number().int().min(0)).length(DAILY_BINS) });
export type DailySpread = z.infer<typeof dailySpreadSchema>;
