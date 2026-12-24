import { lastTenCardPath, lastTenClock, lastTenPastSchema, lastTenVerdict, packLastTenResult, unpackLastTen, unpackLastTenResult, type LastTenBoard, type LastTenDay, type LastTenResult } from '@upndown/shared-types';
import { useState } from 'react';
import { LastTenAccount } from './LastTenAccount.js';
import { LastTenIntro } from './LastTenIntro.js';
import type { LastTenHost } from './host.js';
import { LAST_TEN_KEY, reminderCalendar } from './save.js';

// UpNDown Daily on our own site, and in a frame on somebody else's.

export function linkedResult(path: string): LastTenResult | null {
  const code = /^\/(?:daily|last-ten)\/r\/([\d-]+)$/.exec(path)?.[1];
  return code ? unpackLastTenResult(code) : null;
}
// The friend's result this page was opened with. The address becomes the plain one, so passing it on or keeping it as a bookmark
// does not pass on somebody else's result; the history entry remembers the friend for a reload.
export function takeFriend(): LastTenResult | null {
  const linked = linkedResult(location.pathname);
  if (linked) {
    history.replaceState({ lastTenFriend: packLastTenResult(linked) }, '', '/daily');
    return linked;
  }
  const kept = (history.state as { lastTenFriend?: unknown } | null)?.lastTenFriend;
  return typeof kept === 'string' ? unpackLastTenResult(kept) : null;
}
const site = (): string => `${location.origin}/daily`;
export const shareLink = (result: LastTenResult): string => `${site()}/r/${packLastTenResult(result)}`;
export const shareText = (result: LastTenResult): string => `I solved UpNDown Daily No. ${result.no} in ${lastTenClock(result.seconds)}. ${lastTenVerdict(result)}. Can you beat it? Ten cards, two minutes, free:\n${shareLink(result)}`;

// The PNG the link preview shows, fetched as soon as the puzzle is solved: a phone lets a page share only right after a tap.
let picture: { code: string; file: File } | null = null;
const pictureUrl = (result: LastTenResult): string => lastTenCardPath(packLastTenResult(result));
async function fetchPicture(result: LastTenResult): Promise<void> {
  const code = packLastTenResult(result);
  if (picture?.code === code) return;
  picture = null;
  for (let left = 1; left >= 0; left -= 1) {
    try {
      const response = await fetch(pictureUrl(result));
      // A busy server sends the day's plain picture instead; this one is worth asking for again.
      if (response.ok && response.headers.get('X-Last-Ten-Picture') !== 'plain') {
        picture = { code, file: new File([await response.blob()], `last-ten-${result.no}.png`, { type: 'image/png' }) };
        return;
      }
    } catch { /* Offline: the text and link can still be shared. */ }
    if (left > 0) await new Promise((resolve) => { setTimeout(resolve, 3000); });
  }
}

// Copying the old way still works in a frame that may not use the clipboard.
function copyOldWay(text: string): boolean {
  const focused = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;top:0;opacity:0';
  document.body.append(field);
  field.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch { /* Not here. */ }
  field.remove();
  if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  return copied;
}

async function share(_day: LastTenDay, result: LastTenResult): ReturnType<LastTenHost['share']> {
  const text = shareText(result);
  // On a computer the share sheet is a detour: copying is what people expect.
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch && typeof navigator.share === 'function') {
    const files = picture?.code === packLastTenResult(result) ? [picture.file] : [];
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
    return copyOldWay(text) ? 'copied' : 'failed';
  }
}

function remind(no: number): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([reminderCalendar(no, site(), new Date())], { type: 'text/calendar' }));
  link.download = 'last-ten.ics';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

function Reminder({ no }: { no: number }): JSX.Element {
  const [saved, setSaved] = useState(false);
  return (
    <>
      <button type="button" className="lt-second" onClick={() => { remind(no); setSaved(true); }}>Add a daily reminder</button>
      <p className="lt-small" role="status">{saved ? 'Open the downloaded file to add it to your calendar.' : 'For your own calendar. No email needed.'}</p>
    </>
  );
}

const stored = (): string | null => {
  try { return localStorage.getItem(LAST_TEN_KEY); } catch { return null; /* Storage blocked: play without it. */ }
};

type Sent = { no: number; date: string; grade: number; puzzle: string };
function dayOf(sent: Sent): LastTenDay {
  const puzzle = unpackLastTen(sent.puzzle);
  if (!puzzle) throw new Error('Unreadable puzzle');
  return { no: sent.no, date: sent.date, grade: sent.grade, ...puzzle };
}
// The session cookie goes along, so a signed-in player's plays are their account's.
const post = (path: string, body: unknown): Promise<Response> =>
  fetch(`/api/last-ten/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: JSON.stringify(body) });

export function webHost(place: 'site' | 'embed'): LastTenHost {
  return {
    place,
    friend: place === 'site' ? takeFriend() : null,
    renews: true,
    async load() {
      const response = await fetch('/api/last-ten/today', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { today, counting, now, nextAt } = await response.json() as { today: Sent; counting: boolean; now: number; nextAt: number };
      // By this device's clock, which may be wrong.
      const here = Date.now() + (nextAt - now);
      return { today: dayOf(today), counting, nextAt: here, saved: stored() };
    },
    ...(place === 'site' ? {
      Account: LastTenAccount,
      Intro: LastTenIntro,
      async past(no: number) {
        const response = await fetch(`/api/last-ten/${no}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return dayOf((await response.json() as { puzzle: Sent }).puzzle);
      }
    } : {}),
    // 204: this server keeps no plays.
    plays: {
      async start(start) {
        const { status } = await post('start', start);
        if (status === 429 || status >= 500) throw new Error(`HTTP ${status}`);
      },
      async finish(play) {
        const response = await post('finish', play);
        if (response.status === 200) return await response.json() as LastTenBoard;
        return response.status === 204 || response.status === 400 ? 'refused' : null;
      },
      async board(no, player) {
        const response = await fetch(`/api/last-ten/board/${no}`, { cache: 'no-store', headers: { 'X-Last-Ten-Player': player } });
        return response.status === 200 ? await response.json() as LastTenBoard : null;
      },
      async join(player, results) {
        const response = await post('account', { player, results });
        return response.status === 200 ? lastTenPastSchema.array().parse((await response.json() as { results: unknown }).results) : null;
      }
    },
    stored,
    watch(changed) {
      const heard = (event: StorageEvent): void => { if (event.key === LAST_TEN_KEY) changed(); };
      window.addEventListener('storage', heard);
      return () => window.removeEventListener('storage', heard);
    },
    save(text) {
      try { localStorage.setItem(LAST_TEN_KEY, text); } catch { /* Full or blocked: today's game still goes on in this page. */ }
    },
    count(count) {
      void fetch('/api/last-ten/count', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', keepalive: true, body: JSON.stringify(count) }).catch(() => undefined);
    },
    shareLabel: 'Share your result',
    share,
    shareText,
    prepare: (_day, result) => { void fetchPicture(result); },
    after: (day, result) => (
      <>
        {place === 'site' ? <Reminder no={day.no} /> : null}
        <p className="lt-links"><a href={pictureUrl(result)} download={`last-ten-${result.no}.png`}>Save the picture</a></p>
      </>
    ),
    foot: place === 'site' ? <a href="/">Play the full game, UpNDown</a> : <a href="/daily" target="_blank" rel="noopener">UpNDown Daily</a>
  };
}
