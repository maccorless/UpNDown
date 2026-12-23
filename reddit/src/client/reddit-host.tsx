import { context, getShareData, navigateToPost, showShareSheet, showToast } from '@devvit/web/client';
import { lastTenClock, lastTenVerdict, packLastTenResult, unpackLastTen, unpackLastTenResult, type LastTenResult } from '@upndown/shared-types/last-ten';
import type { LastTenHost } from '@last-ten/host.js';
import { readSave } from '@last-ten/save.js';
import type { CountBody, SaveBody, TodayReply } from '../shared/api.js';
import { After } from './After.js';
import { SaveQueue } from './save-queue.js';

const post = (path: string, body: object): Promise<Response> =>
  fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// No link: Reddit's share sheet adds the one to this post.
export const shareText = (result: LastTenResult): string => `UpNDown Daily No. ${result.no}: ${lastTenClock(result.seconds)}. ${lastTenVerdict(result)}. Can you beat it?`;

export function redditHost(): LastTenHost {
  let today: TodayReply | null = null;
  /** The game's saved text as it is now, and the result already sent. */
  let latest: string | null = null;
  let sent: string | null = null;
  // The last unfinished state: the server checks a result against it.
  let before: SaveBody['now'] = { plays: [], wrong: Array.from({ length: 10 }, () => 0), nudges: 0, seconds: 0 };
  const saves = new SaveQueue<SaveBody>(async (body) => ((await post('/api/save', body)).status >= 500 ? 'again' : 'done'));

  // An older post keeps its own puzzle, so "the next puzzle" is another post.
  const goToNext = async (): Promise<void> => {
    try {
      const response = await post('/api/latest', {});
      const { id } = await response.json() as { id?: `t3_${string}` };
      if (response.ok && id && id !== context.postId) { navigateToPost(id, { presentation: 'expanded', title: 'UpNDown Daily' }); return; }
    } catch { /* Said below. */ }
    showToast('The next puzzle is not up yet. Look in the subreddit in a few minutes.');
  };

  return {
    place: 'reddit',
    friend: unpackLastTenResult(getShareData() ?? ''),
    async load() {
      if (today && today.nextAt <= Date.now()) {
        await goToNext();
      } else {
        const response = await fetch('/api/today');
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        today = await response.json() as TodayReply;
      }
      const puzzle = unpackLastTen(today.puzzle);
      if (!puzzle) throw new Error('Unreadable puzzle');
      // Loaded again after a finish, the text from before it would bring the board back.
      if (latest) today = { ...today, saved: latest };
      const { now } = readSave(today.saved);
      if (now) before = { plays: now.plays, wrong: now.wrong, nudges: now.nudges, seconds: now.seconds };
      return { today: { no: today.no, date: today.date, grade: today.grade, ...puzzle }, counting: true, nextAt: today.nextAt, saved: today.saved };
    },
    save(text) {
      latest = text;
      if (!today?.signedIn) return;
      const { now, done } = readSave(text);
      const result = done[today.no];
      if (now) {
        before = { plays: now.plays, wrong: now.wrong, nudges: now.nudges, seconds: now.seconds };
        saves.put({ no: today.no, now: before });
      } else if (result && readSave(today.saved).done[today.no] !== result && sent !== result) {
        sent = result;
        saves.put({ no: today.no, now: before, result });
      }
    },
    count({ event, no }) {
      const body: CountBody = { event, no };
      void post('/api/count', body).catch(() => undefined);
    },
    shareLabel: 'Share your result',
    async share(_day, result) {
      try {
        await showShareSheet({ title: `UpNDown Daily No. ${result.no}`, text: shareText(result), data: packLastTenResult(result) });
        return 'shared';
      } catch {
        return 'failed';
      }
    },
    after: (_day, result) => (today ? <After today={today} result={result} saved={() => saves.idle()} /> : null)
  };
}
