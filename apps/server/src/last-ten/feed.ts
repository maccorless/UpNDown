import { lastTenCardPath, lastTenToday, type LastTenDay } from '@upndown/shared-types';
import { nextMidnight, playable, type LastTenBank } from './bank.js';
import type { Log } from './log.js';
import { sameSecret } from './secrets.js';

export interface Partner { name: string; key: string }
export const FEED_VERSION = 1;
const MIN_KEY = 20;
const SAMPLE_AGE = 7;
const SAMPLE_SIZE = 7;
const PARTNER_BACK = 7;
const PARTNER_AHEAD = 14;

// LAST_TEN_FEED_KEYS="name:key,name2:key2". An entry that cannot be used is named in the log, never shown.
export function parsePartners(raw: string | undefined, log: Log): Partner[] {
  return (raw ?? '').split(',').map((entry) => entry.trim()).filter(Boolean).flatMap((entry, i) => {
    const at = entry.indexOf(':');
    const name = entry.slice(0, Math.max(at, 0)).trim();
    const key = entry.slice(at + 1).trim();
    if (!/^[\w .-]{1,60}$/.test(name) || key.length < MIN_KEY || /\s/.test(key)) {
      // With no name in front, the entry may be a bare key: give its place only.
      log('warn', 'last_ten.feed_key_ignored', { entry: i + 1, reason: `needs name:key, with a key of at least ${MIN_KEY} characters and no spaces` });
      return [];
    }
    return [{ name, key }];
  });
}
// Looks at every partner, so the time taken does not tell which one came close.
export const partnerOf = (partners: readonly Partner[], key: string): Partner | null =>
  partners.reduce<Partner | null>((found, partner) => (sameSecret(partner.key, key) ? partner : found), null);

const FIELDS = {
  version: 'The format of this feed. It changes only when a field is removed or changes meaning; new fields can appear at any time.',
  access: '"sample" (no key: up to seven puzzles, each at least a week old) or "partner" (the last seven days, today and the next fourteen).',
  today: 'The number of the puzzle of the day, by the date in Chicago.',
  nextAt: 'When the next puzzle becomes the puzzle of the day: midnight in Chicago (America/Chicago), in milliseconds since 1970.',
  puzzles: 'The puzzles, oldest first. Do not show one to players before its date.',
  'puzzles[].no': 'The puzzle number. One a day, counting up.',
  'puzzles[].date': 'The day it belongs to, YYYY-MM-DD, from midnight in Chicago.',
  'puzzles[].grade': 'Expected difficulty, 1 (gentle) to 5 (hard). Easiest on Monday, hardest on Sunday.',
  'puzzles[].up': 'The card showing on the Up pile at the start.',
  'puzzles[].down': 'The card showing on the Down pile at the start.',
  'puzzles[].stacks': 'Three stacks of 4, 3 and 3 cards. The first number of each is the front card, the only one that can be played.',
  'puzzles[].picture': 'A 1200 by 630 PNG to invite players. It shows a sample board, not this puzzle. It is null until the day comes.'
} as const;
const RULES = [
  'Play all ten cards. Only the front card of a stack can be played, onto either pile.',
  'On the Up pile a card must be higher than the one showing, or exactly ten lower.',
  'On the Down pile a card must be lower than the one showing, or exactly ten higher.',
  'Every puzzle has exactly one answer: which cards go on which pile, in what order.'
] as const;

export function feedBody(bank: LastTenBank, partner: boolean, now: number, base: string) {
  const today = lastTenToday(now);
  const [from, to] = partner ? [today - PARTNER_BACK, today + PARTNER_AHEAD] : [today - SAMPLE_AGE - SAMPLE_SIZE + 1, today - SAMPLE_AGE];
  const puzzles: LastTenDay[] = [];
  for (let no = Math.max(1, from); no <= to; no += 1) {
    const day = partner ? bank.any(no) : playable(bank, no, now);
    if (day) puzzles.push(day);
  }
  return {
    version: FEED_VERSION,
    name: 'UpNDown Daily, the two-minute card puzzle',
    access: partner ? 'partner' : 'sample',
    play: `${base}/daily`,
    embed: `<script src="${base}/daily/embed.js" async></script>`,
    today,
    nextAt: nextMidnight(now),
    rules: RULES,
    fields: FIELDS,
    answers: 'Answers are not in the feed. Each puzzle has one, and a player who has placed all ten cards by the rules has found it.',
    puzzles: puzzles.map(({ no, date, grade, up, down, stacks }) => ({
      no, date, grade, up, down, stacks, picture: no <= today ? `${base}${lastTenCardPath(`day-${no}`)}` : null
    }))
  };
}
