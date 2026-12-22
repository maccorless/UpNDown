import type { LastTenPlay } from '@upndown/engine';

// What the web views and the app's own server say to each other. Nothing else is ever contacted.
export interface TodayReply {
  no: number;
  date: string;
  grade: number;
  puzzle: string;
  /** When this puzzle's day ends. In the past for an older post. */
  nextAt: number;
  signedIn: boolean;
  /** This player's record, as the game's own saved text (save.ts). Null for a logged-out player. */
  saved: string | null;
  commented: boolean;
}
export interface SaveBody {
  no: number;
  /** The latest unfinished state. With `result`, the state just before the last card. */
  now: { plays: LastTenPlay[]; wrong: number[]; nudges: number; seconds: number };
  /** The result code, once solved. */
  result?: string;
}
export interface CountBody { no: number; event: 'start' | 'finish' | 'share' | 'visit' | 'nextDay' | 'nextWeek' }

/** Upper ends of the time groups, in seconds. The last group is everything slower. */
export const TIME_GROUPS = [60, 120, 180, 300, 600] as const;
export const TIME_GROUP_NAMES = ['Under 1 min', '1 to 2 min', '2 to 3 min', '3 to 5 min', '5 to 10 min', 'Over 10 min'] as const;
export const timeGroup = (seconds: number): number => {
  const at = TIME_GROUPS.findIndex((end) => seconds < end);
  return at < 0 ? TIME_GROUPS.length : at;
};
export interface ResultsReply {
  no: number;
  solved: number;
  /** How many solved it with no wrong turn and no nudge. */
  clean: number;
  times: number[];
  /** This player's own result code, if any. */
  mine: string | null;
}
