import { lastTenDate, lastTenFinishSchema, packLastTenResult, unpackLastTenResult, type LastTenFinish, type LastTenPast, type LastTenResult } from '@upndown/shared-types';
import type { LastTenGame, LastTenPlay } from '@upndown/engine';

// What one player's browser (or, on Reddit, their record) keeps: finished puzzles, the one being played, and which anonymous
// counts were already sent. It is one JSON text, so any host can store it.
export interface SavedGame { no: number; plays: LastTenPlay[]; wrong: number[]; nudges: number; backs: number; seconds: number }
export interface LastTenSave {
  /** Result codes by puzzle number. Only puzzles finished on their own day are here, which is what a streak counts. */
  done: Record<string, string>;
  /** Puzzles finished after their day, from the calendar. */
  late: Record<string, string>;
  /** How many times plays were taken back, by puzzle, where that is not 0. */
  backs: Record<string, number>;
  /** The game of the day, and a game of an earlier day, each left part-way. */
  now: SavedGame | null;
  old: SavedGame | null;
  /** A random number this browser made up, so its plays can be told from another's, and the account they were joined to. */
  player: string;
  account: string | null;
  /** Finished plays the server has not answered for yet. */
  unsent: LastTenFinish[];
  /** The last puzzle for which each once-a-day count was sent. */
  counted: Record<string, number>;
  /** Friends' results whose links were opened, latest last, so opening one again is not another visit. */
  seen: string[];
}
// randomUUID is missing on a page without https.
const newPlayer = (): string => {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  return [...b].map((n, i) => `${[4, 6, 8, 10].includes(i) ? '-' : ''}${n.toString(16).padStart(2, '0')}`).join('');
};
export const emptySave = (): LastTenSave => ({ done: {}, late: {}, backs: {}, now: null, old: null, player: newPlayer(), account: null, unsent: [], counted: {}, seen: [] });
export const LAST_TEN_KEY = 'upndown.last-ten.v1';
const KEEP = 4000;
const KEEP_UNSENT = 20;
const KEEP_SEEN = 30;
const isPlay = (p: LastTenPlay | null): boolean => Boolean(p) && Number.isInteger(p!.card) && (p!.pile === 'up' || p!.pile === 'down');

const results = (raw: Record<string, string> | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(raw ?? {}).filter(([no, code]) => typeof code === 'string' && unpackLastTenResult(code)?.no === Number(no)));
const whole = (raw: Record<string, number> | undefined): Record<string, number> => Object.fromEntries(Object.entries(raw ?? {}).filter(([, n]) => Number.isInteger(n) && n >= 0));
const gameOf = (now: SavedGame | null | undefined): SavedGame | null =>
  (now && Number.isInteger(now.no) && Array.isArray(now.plays) && now.plays.every(isPlay) && Number.isFinite(now.seconds) && now.seconds >= 0 && Number.isInteger(now.nudges)
    && Array.isArray(now.wrong) && now.wrong.length === 10 && now.wrong.every(Number.isInteger)
    ? { ...now, backs: Number.isInteger(now.backs) ? now.backs : 0 } : null);

export function readSave(text: string | null): LastTenSave {
  try {
    const raw = JSON.parse(text ?? 'null') as Partial<LastTenSave> | null;
    if (!raw || typeof raw !== 'object') return emptySave();
    return {
      done: results(raw.done), late: results(raw.late), backs: whole(raw.backs), now: gameOf(raw.now), old: gameOf(raw.old),
      player: typeof raw.player === 'string' && /^[0-9a-f-]{36}$/.test(raw.player) ? raw.player : newPlayer(),
      account: typeof raw.account === 'string' ? raw.account : null,
      unsent: Array.isArray(raw.unsent) ? raw.unsent.filter((play) => lastTenFinishSchema.safeParse(play).success) : [],
      counted: whole(raw.counted),
      seen: Array.isArray(raw.seen) ? raw.seen.filter((code) => typeof code === 'string') : []
    };
  } catch {
    return emptySave();
  }
}
export function writeSave(save: LastTenSave): string {
  const latest = (all: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(all).sort(([a], [b]) => Number(b) - Number(a)).slice(0, KEEP));
  return JSON.stringify({ ...save, done: latest(save.done), late: latest(save.late), seen: save.seen.slice(-KEEP_SEEN), unsent: save.unsent.slice(-KEEP_UNSENT) });
}
// What this page knows joined with what is stored: another tab may have written since. The first result of a puzzle stands, and
// a part-way game is this page's only while it is being played here.
export function mergeSaves(mine: LastTenSave, stored: LastTenSave, playingHere: 'now' | 'old' | null): LastTenSave {
  // Another tab signed in or out: what is stored is another player's, and only the game being played here goes on in it.
  if (stored.account !== mine.account || stored.player !== mine.player) return playingHere ? { ...stored, [playingHere]: mine[playingHere] } : stored;
  const done = { ...mine.done, ...stored.done };
  const late = { ...mine.late, ...stored.late };
  const left = (which: 'now' | 'old'): SavedGame | null => {
    const game = playingHere === which ? mine[which] : stored[which];
    return game && (done[game.no] ?? late[game.no]) ? null : game;
  };
  const counted = { ...stored.counted };
  for (const [event, no] of Object.entries(mine.counted)) counted[event] = Math.max(no, counted[event] ?? 0);
  return {
    done, late, backs: { ...mine.backs, ...stored.backs }, now: left('now'), old: left('old'), player: stored.player, account: stored.account,
    unsent: stored.unsent, counted, seen: [...new Set([...stored.seen, ...mine.seen])]
  };
}
export const savedGame = (no: number, game: LastTenGame, seconds: number): SavedGame =>
  ({ no, plays: [...game.plays], wrong: [...game.wrong], nudges: game.nudges, backs: game.backs, seconds });

// The latest results as the server takes them, and its answer put with what is here. What the account has stands.
export const pastOf = (save: LastTenSave): LastTenPast[] => [...Object.entries(save.done), ...Object.entries(save.late).filter(([no]) => !save.done[no])]
  .sort(([a], [b]) => Number(b) - Number(a)).slice(0, 400).map(([no, code]) => ({ code, backs: save.backs[no] ?? 0, late: !save.done[no] }));
// A finish that reached the server late, after a lost connection, was still on its day here.
export function joinPast(save: LastTenSave, past: readonly LastTenPast[]): LastTenSave {
  const next = { ...save, done: { ...save.done }, late: { ...save.late }, backs: { ...save.backs } };
  for (const { code, backs, late } of past) {
    const result = unpackLastTenResult(code);
    if (!result || (late && next.done[result.no])) continue;
    delete next.done[result.no];
    delete next.late[result.no];
    next[late ? 'late' : 'done'][result.no] = packLastTenResult(result);
    next.backs[result.no] = backs;
  }
  for (const which of ['now', 'old'] as const) if (next[which] && resultOf(next, next[which].no)) next[which] = null;
  return next;
}

export const resultOf = (save: LastTenSave, no: number): LastTenResult | null => {
  const code = save.done[no] ?? save.late[no];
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
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UpNDown//Daily//EN', 'BEGIN:VEVENT', `UID:last-ten-${no}@upndown`,
    `DTSTAMP:${lastTenDate(no).replaceAll('-', '')}T000000Z`, `DTSTART:${local}`, 'DURATION:PT5M', 'RRULE:FREQ=DAILY', 'SUMMARY:UpNDown Daily: today\'s puzzle',
    `DESCRIPTION:${url}`, `URL:${url}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:UpNDown Daily: today\'s puzzle', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
