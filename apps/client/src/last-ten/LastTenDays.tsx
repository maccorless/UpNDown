import { useState } from 'react';
import { lastTenClock, lastTenDate, lastTenNumber, unpackLastTenResult, type LastTenBar, type LastTenBoard } from '@upndown/shared-types';
import { resultOf, type LastTenSave } from './save.js';

const WHY: Record<LastTenBar, string> = {
  help: 'You took back or checked this time, so your time is not listed.',
  address: 'Someone on your internet connection played before you. Only the first play from a connection is listed.',
  again: 'You had played this one before. Only a first play is listed.',
  late: 'The list closed when this puzzle\'s day ended. Your time is kept in your own days.',
  begun: 'This game began before we could time it, so it is not listed.',
  quick: 'We could not confirm this time, so it is not listed.'
};

/** The day's five fastest. */
export function Board({ board, old }: { board: LastTenBoard; old: boolean }): JSX.Element {
  const { top, mine, solved } = board;
  const outside = mine && 'place' in mine && mine.place > top.length ? mine : null;
  const row = (place: number, name: string, seconds: number, me: boolean): JSX.Element => (
    <li key={place} className={me ? 'lt-me' : undefined}><span>{place}</span><span>{name}</span><span>{lastTenClock(seconds)}</span></li>
  );
  return (
    <section className="lt-board" aria-labelledby="lt-board">
      <h2 id="lt-board">{old ? 'Fastest that day' : 'Today\'s fastest five'}</h2>
      {top.length > 0 ? (
        <ol>
          {top.map((r) => row(r.place, r.me ? `${r.name ?? 'Guest'} (you)` : r.name ?? 'Guest', r.seconds, r.me))}
          {outside ? row(outside.place, 'You', outside.seconds, true) : null}
        </ol>
      ) : <p>{old ? 'Nobody made the list that day.' : 'Nobody yet. The first place is open.'}</p>}
      {mine && 'bar' in mine ? <p>{WHY[mine.bar]}</p> : null}
      <p className="lt-fine">No take-backs, no checks, first play only. Timed from Start to finish without a pause.{solved > 0 ? ` Solved by ${solved.toLocaleString('en')} so far.` : ''}</p>
    </section>
  );
}

/** 1st, 2nd, 3rd, 4th, 11th, 21st. */
export const ordinal = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

const times = (n: number, one: string): string => `${n}\u00a0${one}${n === 1 ? '' : 's'}`;
const monthOf = (no: number): string => lastTenDate(no).slice(0, 7);
const step = (month: string, by: number): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1)).toISOString().slice(0, 7);

/** The player's own days, a month at a time. Every day so far opens: its result, or its puzzle if it was missed. */
export function Days({ save, today, open, onOpen }: { save: LastTenSave; today: number; open: number; onOpen: (no: number) => Promise<boolean> }): JSX.Element {
  const [month, setMonth] = useState(() => monthOf(open));
  const [failed, setFailed] = useState(false);
  const first = new Date(`${month}-01T00:00:00Z`);
  const name = first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const blanks = (first.getUTCDay() + 6) % 7;
  const days = Array.from({ length }, (_, i) => {
    const date = `${month}-${String(i + 1).padStart(2, '0')}`;
    const no = lastTenNumber(date);
    const result = no !== null && no <= today ? resultOf(save, no) : null;
    return { date: i + 1, no: no !== null && no <= today ? no : null, result, backs: result ? save.backs[result.no] ?? 0 : 0, late: Boolean(result && !save.done[result.no]) };
  });
  const solved = days.filter((d) => d.result);
  const sum = (of: (d: (typeof days)[number]) => number): number => solved.reduce((total, d) => total + of(d), 0);
  const all = Object.values({ ...save.late, ...save.done }).flatMap((code) => unpackLastTenResult(code)?.seconds ?? []);
  return (
    <section className="lt-days" aria-labelledby="lt-days">
      <h2 id="lt-days">Your days</h2>
      <div className="lt-month">
        <button type="button" aria-label="The month before" disabled={month <= monthOf(1)} onClick={() => setMonth(step(month, -1))}>‹</button>
        <h3 aria-live="polite">{name}</h3>
        <button type="button" aria-label="The month after" disabled={month >= monthOf(today)} onClick={() => setMonth(step(month, 1))}>›</button>
      </div>
      <ol className="lt-grid">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <li key={`w${i}`} className="lt-weekday" aria-hidden="true">{d}</li>)}
        {Array.from({ length: blanks }, (_, i) => <li key={`b${i}`} aria-hidden="true" />)}
        {days.map(({ date, no, result, backs, late }) => (
          <li key={date}>
            {no === null ? <span className="lt-day lt-ahead">{date}</span> : (
              <button
                type="button"
                className={`lt-day ${result ? (late ? 'lt-late' : 'lt-solved') : 'lt-missed'}${no === today ? ' lt-today' : ''}`}
                aria-current={no === open ? 'true' : undefined}
                aria-label={`${date} ${name}, ${result
                  ? `solved${late ? ' later' : ''} in ${lastTenClock(result.seconds)}, ${times(backs, 'take-back')}, ${times(result.nudges, 'check')}`
                  : no === today ? 'today, not solved yet' : 'missed, play it now'}`}
                onClick={() => { void onOpen(no).then((opened) => setFailed(!opened)); }}
              >
                <span>{date}</span>
                <strong>{result ? lastTenClock(result.seconds) : 'Play'}</strong>
                <span className="lt-marks">{backs > 0 ? <span>↶{backs}</span> : null}{result && result.nudges > 0 ? <span>✓{result.nudges}</span> : null}</span>
              </button>
            )}
          </li>
        ))}
      </ol>
      <p role="status">{failed ? 'That puzzle did not load. Try again.' : ''}</p>
      <p>{solved.length > 0 ? `This month: ${solved.length} solved, ${times(sum((d) => d.backs), 'take-back')}, ${times(sum((d) => d.result!.nudges), 'check')}.` : 'Nothing solved this month yet.'}
        {all.length > 0 ? ` In all: ${all.length} solved, best time ${lastTenClock(Math.min(...all))}.` : ''}</p>
      <p className="lt-fine">↶ take-backs, ✓ checks. Outlined days were solved later than their day.</p>
    </section>
  );
}
