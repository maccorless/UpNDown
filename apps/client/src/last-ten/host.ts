import type { ComponentType, ReactNode } from 'react';
import type { LastTenBoard, LastTenCount, LastTenDay, LastTenFinish, LastTenPast, LastTenPlace, LastTenResult, LastTenStart } from '@upndown/shared-types';

export interface AccountProps { onUser: (id: string | null, owner?: boolean) => void; onNamed: () => void; solved: number; streak: number }
/** `first`: nothing has been played in this browser yet. */
export interface IntroProps { first: boolean; onStart: () => void }

// Where the puzzle is being played. The game itself is the same on the site, inside other sites and on Reddit.
export interface LastTenHost {
  place: LastTenPlace;
  load: () => Promise<{ today: LastTenDay; counting: boolean; nextAt: number; saved: string | null }>;
  save: (text: string) => void;
  /** What is stored now, where another tab may have changed it, and a call whenever one does. */
  stored?: () => string | null;
  watch?: (changed: () => void) => () => void;
  /** True where load() brings the next day's puzzle once this one's day is over. An older Reddit post keeps its own. */
  renews?: boolean;
  count: (count: LastTenCount) => void;
  /** An earlier day's puzzle. Left out where only the day's own is offered; then there is no calendar. */
  past?: (no: number) => Promise<LastTenDay>;
  /** Plays by player, and the day's fastest. Null from any of them: no answer now, or none kept here. */
  plays?: {
    start: (start: LastTenStart) => Promise<void>;
    /** 'refused': the server will never take this one. */
    finish: (play: LastTenFinish) => Promise<LastTenBoard | 'refused' | null>;
    board: (no: number, player: string) => Promise<LastTenBoard | null>;
    /** Puts this browser's plays with the account signed in here, and answers with all of the account's. */
    join: (player: string, results: LastTenPast[]) => Promise<LastTenPast[] | null>;
  };
  /** Signing in. Calls onUser when it is known who is here: an account's id, or null for a guest. */
  Account?: ComponentType<AccountProps>;
  /** Explains the game to somebody new to it, on the start screen. */
  Intro?: ComponentType<IntroProps>;
  /** What the picture says at its foot. Left out: our own address. */
  where?: string;
  shareLabel: string;
  share: (day: LastTenDay, result: LastTenResult) => Promise<'shared' | 'copied' | 'failed' | 'cancelled'>;
  /** What Share sends, shown to be copied by hand when Share does not work. */
  shareText?: (result: LastTenResult) => string;
  /** Called when a result is on screen, so a picture can be ready before Share is pressed. */
  prepare?: (day: LastTenDay, result: LastTenResult) => void;
  /** The result in the link that was opened, if any. */
  friend?: LastTenResult | null;
  /** Under the result: links and extras that make sense in this place. */
  after?: (day: LastTenDay, result: LastTenResult) => ReactNode;
  /** In place of the countdown to tomorrow's puzzle, where there is no tomorrow. */
  next?: ReactNode;
  foot?: ReactNode;
}
