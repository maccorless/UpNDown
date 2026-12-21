import { dailyDateOf, dailyDayNumber, dailyResultPayloadSchema } from '@upndown/shared-types';

// The Daily Deal scores this browser has played, by UTC date. A day is played once: a score here means the day is done.
// `sent` is set once the server has the score (signed in only). `plays` are the game's card plays, which is what is sent: the
// server replays them and works out the score itself.
export const DAILY_KEY = 'upndown.daily.v1';
const KEEP_DAYS = 400;

export interface DailyEntry { score: number; sent?: boolean; plays?: [string, number][] }
export type DailyRecord = Record<string, DailyEntry>;

export function readDaily(): DailyRecord {
  try {
    const raw = JSON.parse(localStorage.getItem(DAILY_KEY) ?? '{}') as unknown;
    if (!raw || typeof raw !== 'object') return {};
    const out: DailyRecord = {};
    for (const [date, entry] of Object.entries(raw as Record<string, unknown>)) {
      const score = (entry as { score?: unknown } | null)?.score;
      if (dailyDayNumber(date) === null || typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > 100) continue;
      const plays = dailyResultPayloadSchema.shape.plays.safeParse((entry as { plays?: unknown }).plays);
      out[date] = { score, ...((entry as { sent?: unknown }).sent === true ? { sent: true } : {}), ...(plays.success ? { plays: plays.data } : {}) };
    }
    return out;
  } catch {
    return {};
  }
}

export function writeDaily(record: DailyRecord, nowMs: number): void {
  const oldest = dailyDayNumber(dailyDateOf(nowMs - KEEP_DAYS * 86_400_000)) ?? 0;
  const kept = Object.fromEntries(Object.entries(record).filter(([date]) => (dailyDayNumber(date) ?? -1) >= oldest));
  try {
    localStorage.setItem(DAILY_KEY, JSON.stringify(kept));
  } catch {
    // Storage full or blocked: the day is still played in this tab.
  }
}

// Days in a row with a Daily Deal played, up to today. A run that ended yesterday is still alive until today is over.
export function dailyStreak(record: DailyRecord, today: string): number {
  const todayNumber = dailyDayNumber(today);
  if (todayNumber === null) return 0;
  const played = new Set(Object.keys(record).map((date) => dailyDayNumber(date)));
  let day = played.has(todayNumber) ? todayNumber : todayNumber - 1;
  let streak = 0;
  while (played.has(day)) {
    streak += 1;
    day -= 1;
  }
  return streak;
}

export const dailyShareText = (label: string, score: number): string => `UpNDown Daily ${label}: ${score}/100`;
