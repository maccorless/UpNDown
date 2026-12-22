import { lastTenClock, lastTenVerdict, packLastTenResult, unpackLastTen, unpackLastTenResult, type LastTenDay, type LastTenResult } from '@upndown/shared-types';
import type { LastTenHost } from './host.js';
import { reminderCalendar } from './save.js';

// Last Ten on our own site, and in a frame on somebody else's.
export const LAST_TEN_KEY = 'upndown.last-ten.v1';

export function linkedResult(path: string): LastTenResult | null {
  const code = /^\/last-ten\/r\/([\d-]+)$/.exec(path)?.[1];
  return code ? unpackLastTenResult(code) : null;
}
const site = (): string => `${location.origin}/last-ten`;
export const shareLink = (result: LastTenResult): string => `${site()}/r/${packLastTenResult(result)}`;
export const shareText = (result: LastTenResult): string => `Last Ten No. ${result.no}: ${lastTenClock(result.seconds)}. ${lastTenVerdict(result)}.\n${shareLink(result)}`;

// The PNG the link preview shows, fetched as soon as the puzzle is solved: a phone lets a page share only right after a tap.
let picture: File | null = null;
const pictureUrl = (result: LastTenResult): string => `/last-ten/card/${packLastTenResult(result)}.png`;
async function fetchPicture(result: LastTenResult): Promise<void> {
  try {
    const response = await fetch(pictureUrl(result));
    if (response.ok) picture = new File([await response.blob()], `last-ten-${result.no}.png`, { type: 'image/png' });
  } catch {
    picture = null;
  }
}

async function share(_day: LastTenDay, result: LastTenResult): ReturnType<LastTenHost['share']> {
  const text = shareText(result);
  // On a computer the share sheet is a detour: copying is what people expect.
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch && typeof navigator.share === 'function') {
    const files = picture ? [picture] : [];
    const withPicture = files.length > 0 && navigator.canShare?.({ files, text });
    try {
      await navigator.share(withPicture ? { files, text } : { text });
      return 'shared';
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}

function remind(no: number): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([reminderCalendar(no, site(), new Date())], { type: 'text/calendar' }));
  link.download = 'last-ten.ics';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

export function webHost(place: 'site' | 'embed'): LastTenHost {
  return {
    place,
    friend: linkedResult(location.pathname),
    async load() {
      const response = await fetch('/api/last-ten/today');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { today, counting, nextAt } = await response.json() as { today: { no: number; date: string; grade: number; puzzle: string }; counting: boolean; nextAt: number };
      const puzzle = unpackLastTen(today.puzzle);
      if (!puzzle) throw new Error('Unreadable puzzle');
      let saved: string | null = null;
      try { saved = localStorage.getItem(LAST_TEN_KEY); } catch { /* Storage blocked: play without it. */ }
      return { today: { no: today.no, date: today.date, grade: today.grade, ...puzzle }, counting, nextAt, saved };
    },
    save(text) {
      try { localStorage.setItem(LAST_TEN_KEY, text); } catch { /* Full or blocked: today's game still goes on in this page. */ }
    },
    count(count) {
      void fetch('/api/last-ten/count', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', keepalive: true, body: JSON.stringify(count) }).catch(() => undefined);
    },
    shareLabel: 'Share your result',
    share,
    prepare: (_day, result) => { void fetchPicture(result); },
    after: (day, result) => (
      <p className="lt-links">
        <a href={pictureUrl(result)} download={`last-ten-${result.no}.png`}>Save the picture</a>
        {place === 'site' ? <button type="button" className="lt-link" onClick={() => remind(day.no)}>Remind me daily</button> : null}
      </p>
    ),
    foot: place === 'site' ? <a href="/">Play the full game, UpNDown</a> : <a href="/last-ten" target="_blank" rel="noopener">Last Ten by UpNDown</a>
  };
}
