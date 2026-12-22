import type { ReactNode } from 'react';
import type { LastTenCount, LastTenDay, LastTenPlace, LastTenResult } from '@upndown/shared-types';

// Where the puzzle is being played. The game itself is the same on the site, inside other sites and on Reddit.
export interface LastTenHost {
  place: LastTenPlace;
  load: () => Promise<{ today: LastTenDay; counting: boolean; nextAt: number; saved: string | null }>;
  save: (text: string) => void;
  count: (count: LastTenCount) => void;
  /** What the picture says at its foot. Left out: our own address. */
  where?: string;
  shareLabel: string;
  share: (day: LastTenDay, result: LastTenResult) => Promise<'shared' | 'copied' | 'failed' | 'cancelled'>;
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
