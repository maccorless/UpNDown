import { lastTenDate, unpackLastTenResult, type LastTenResult } from '@upndown/shared-types';
import type { LastTenGame, LastTenPlay } from '@upndown/engine';

// What one player's browser (or, on Reddit, their record) keeps: finished puzzles, the one being played, and which anonymous
// counts were already sent. It is one JSON text, so any host can store it.
export interface LastTenSave {
  /** Result codes by puzzle number. Only puzzles finished on their own day are here, which is what a streak counts. */
  done: Record<string, string>;
  now: { no: number; plays: LastTenPlay[]; wrong: number[]; nudges: number; seconds: number } | null;
  /** The last puzzle for which each once-a-day count was sent. */
  counted: Record<string, number>;
}
export const emptySave = (): LastTenSave => ({ done: {}, now: null, counted: {} });
const KEEP = 400;

export function readSave(text: string | null): LastTenSave {
  try {
    const raw = JSON.parse(text ?? 'null') as Partial<LastTenSave> | null;
    if (!raw || typeof raw !== 'object') return emptySave();
    const done = Object.fromEntries(Object.entries(raw.done ?? {}).filter(([no, code]) => typeof code === 'string' && unpackLastTenResult(code)?.no === Number(no)));
    const now = raw.now;
    const nowOk = now && Number.isInteger(now.no) && Array.isArray(now.plays) && Number.isFinite(now.seconds) && Number.isInteger(now.nudges)
      && Array.isArray(now.wrong) && now.wrong.length === 10 && now.wrong.every(Number.isInteger);
    return { done, now: nowOk ? now : null, counted: raw.counted && typeof raw.counted === 'object' ? raw.counted : {} };
  } catch {
    return emptySave();
  }
}
export function writeSave(save: LastTenSave): string {
  const done = Object.fromEntries(Object.entries(save.done).sort(([a], [b]) => Number(b) - Number(a)).slice(0, KEEP));
  return JSON.stringify({ ...save, done });
}
export const savedGame = (no: number, game: LastTenGame, seconds: number): LastTenSave['now'] =>
  ({ no, plays: [...game.plays], wrong: [...game.wrong], nudges: game.nudges, seconds });

export const resultOf = (save: LastTenSave, no: number): LastTenResult | null => {
  const code = save.done[no];
  return code ? unpackLastTenResult(code) : null;
};
// Days in a row finished, up to today. Yesterday's run is alive until today is over.
export function lastTenStreak(save: LastTenSave, today: number): number {
  let no = save.done[today] ? today : today - 1;
  let streak = 0;
  for (; save.done[no]; no -= 1) streak += 1;
  return streak;
}

// A calendar file with a reminder every day from tomorrow, at the hour it is now. No account, no address: it stays on the device.
export function reminderCalendar(no: number, url: string, now: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  const at = new Date(now.getTime() + 86_400_000);
  const local = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}T${two(at.getHours())}${two(at.getMinutes())}00`;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UpNDown//Last Ten//EN', 'BEGIN:VEVENT', `UID:last-ten-${no}@upndown`,
    `DTSTAMP:${lastTenDate(no).replaceAll('-', '')}T000000Z`, `DTSTART:${local}`, 'DURATION:PT5M', 'RRULE:FREQ=DAILY', 'SUMMARY:Last Ten: today\'s puzzle',
    `DESCRIPTION:${url}`, `URL:${url}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Last Ten: today\'s puzzle', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
