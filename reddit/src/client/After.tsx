import { useEffect, useState } from 'react';
import { showLoginPrompt } from '@devvit/web/client';
import type { LastTenResult } from '@upndown/shared-types/last-ten';
import { timeGroup, TIME_GROUP_NAMES, type ResultsReply, type TodayReply } from '../shared/api.js';

// Under a result: how everyone did, and the player's own choice to comment. Commenting is its own button and does nothing else.
export function After({ today, result, saved }: { today: TodayReply; result: LastTenResult; saved: () => Promise<void> }): JSX.Element {
  const [all, setAll] = useState<ResultsReply | null>(null);
  const [comment, setComment] = useState<'no' | 'sending' | 'yes'>(today.commented ? 'yes' : 'no');
  const [said, setSaid] = useState('');

  useEffect(() => {
    let here = true;
    void saved().then(() => fetch('/api/results')).then((r) => r.json()).then((r: ResultsReply) => { if (here) setAll(r); }).catch(() => undefined);
    return () => { here = false; };
  }, [saved]);

  const send = async (): Promise<void> => {
    setComment('sending');
    setSaid('');
    try {
      await saved();
      const response = await fetch('/api/comment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ no: today.no }) });
      if (response.ok) { setComment('yes'); setSaid('Your result is in the comments.'); return; }
      setSaid(((await response.json()) as { error?: string }).error ?? 'That did not work. Try again.');
    } catch {
      setSaid('That did not work. Try again.');
    }
    setComment('no');
  };

  const mine = timeGroup(result.seconds);
  const most = Math.max(1, ...(all?.times ?? []));
  return (
    <div className="rd-after">
      {today.signedIn ? (
        <>
          <button type="button" className="rd-second" disabled={comment !== 'no'} onClick={() => { void send(); }}>
            {comment === 'yes' ? 'Result commented' : comment === 'sending' ? 'Commenting…' : 'Comment my result'}
          </button>
          <p className="rd-said" role="status">{said}</p>
        </>
      ) : (
        <button type="button" className="rd-second" onClick={() => showLoginPrompt()}>Log in to keep a streak</button>
      )}
      {all && all.solved > 0 ? (
        <section className="rd-times" aria-label="How everyone did">
          <h3>{all.solved === 1 ? '1 player has solved it' : `${all.solved.toLocaleString('en')} players have solved it`}</h3>
          <ul>
            {TIME_GROUP_NAMES.map((name, i) => (
              <li key={name} className={i === mine ? 'rd-mine' : undefined}>
                <span>{name}</span>
                <i aria-hidden="true"><b style={{ width: `${(100 * all.times[i]!) / most}%` }} /></i>
                <span>{all.times[i]!.toLocaleString('en')}{i === mine ? <em> You</em> : null}</span>
              </li>
            ))}
          </ul>
          {all.clean > 0 ? <p>{all.clean.toLocaleString('en')} without one wrong turn.</p> : null}
        </section>
      ) : null}
    </div>
  );
}
