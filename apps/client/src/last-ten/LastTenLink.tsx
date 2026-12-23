import { useState } from 'react';
import { lastTenClock, lastTenOpens, lastTenToday } from '@upndown/shared-types';
import { LAST_TEN_KEY, lastTenStreak, readSave, resultOf } from './save.js';

// The way to UpNDown Daily from the front page. It is a page of its own (last-ten.html), so a link, not a screen of this app.
export function LastTenLink(): JSX.Element {
  const [said] = useState(() => {
    const now = Date.now();
    const no = lastTenToday(now) || null;
    let save = readSave(null);
    try { save = readSave(localStorage.getItem(LAST_TEN_KEY)); } catch { /* Storage blocked: as on a first visit. */ }
    const result = no === null ? null : resultOf(save, no);
    if (no !== null && result) {
      const hours = Math.ceil((lastTenOpens(no + 1) - now) / 3_600_000);
      return { title: `UpNDown Daily · solved in ${lastTenClock(result.seconds)}`, more: `The next one opens in ${hours === 1 ? 'less than an hour' : `about ${hours} hours`}.` };
    }
    const streak = no === null ? 0 : lastTenStreak(save, no);
    return { title: 'UpNDown Daily · today\'s puzzle', more: streak > 1 ? `Keep your ${streak}-day run going.` : 'Ten cards, two piles, one answer. About two minutes.' };
  });
  return (
    <a className="daily-card last-ten-card" href="/daily" data-testid="last-ten-link">
      <span className="daily-card-title">{said.title}</span>
      <span className="daily-card-desc">{said.more}</span>
      <span className="daily-card-desc">Easiest on Monday, hardest on Sunday: a tribute to the New York Times crossword.</span>
    </a>
  );
}
