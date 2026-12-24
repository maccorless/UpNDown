import { useCallback, useRef, useState } from 'react';
import { Modal } from '../Modal.js';
import type { IntroProps } from './host.js';

export const INTRO_KEY = 'upndown.last-ten.intro.v1';
const wasSeen = (): boolean => {
  try { return localStorage.getItem(INTRO_KEY) === 'seen'; } catch { return false; /* Storage blocked: shown again next time. */ }
};

const EXAMPLES = [
  { name: 'Up', top: 57, takes: [[63, 'any higher'], [47, 'exactly 10 lower']], not: [52, 'too low'] },
  { name: 'Down', top: 30, takes: [[22, 'any lower'], [40, 'exactly 10 higher']], not: [35, 'too high'] }
] as const;

// For somebody who has never met UpNDown: what it is, and how to play, in one look. It opens by itself on a first visit, and from
// "How to play" at any time.
export function LastTenIntro({ first, onStart }: IntroProps): JSX.Element {
  const [open, setOpen] = useState(() => first && !wasSeen());
  const again = useRef<HTMLInputElement>(null);
  const close = useCallback((): void => {
    try {
      if (again.current?.checked) localStorage.setItem(INTRO_KEY, 'seen');
      else localStorage.removeItem(INTRO_KEY);
    } catch { /* Storage blocked. */ }
    setOpen(false);
  }, []);
  return (
    <>
      <p className="lt-small"><button type="button" className="lt-link" onClick={() => setOpen(true)}>New to UpNDown? How to play</button></p>
      {open ? (
        <Modal className="lt-intro" dismiss="any" onClose={close} labelledBy="lt-intro-title">
          <h2 id="lt-intro-title" tabIndex={-1} data-autofocus>New to UpNDown?</h2>
          <p>UpNDown is a card game for 2 to 6 people who win or lose together. This is its daily puzzle: the same idea, just for you, in about two minutes.</p>
          <p><strong>Play all ten cards onto two piles.</strong> Only the front card of each stack can move.</p>
          <div className="lt-examples">
            {EXAMPLES.map(({ name, top, takes, not }) => (
              <div key={name} className={`lt-example lt-${name.toLowerCase()}`}>
                <h3>{name} <span>at {top}</span></h3>
                <ul>
                  {takes.map(([card, why]) => <li key={card}><b>{card}</b> <span><span aria-hidden="true">✓</span> {why}</span></li>)}
                  <li><b>{not[0]}</b> <span><span aria-hidden="true">✗</span> {not[1]}</span></li>
                </ul>
              </div>
            ))}
          </div>
          <p>There is one answer and no luck. Before each play, look at what it leaves you.</p>
          <button type="button" className="lt-main" onClick={() => { close(); onStart(); }}>Play the puzzle</button>
          <div className="lt-intro-foot">
            <label><input type="checkbox" ref={again} defaultChecked /> Don&apos;t show this again</label>
            <button type="button" className="lt-link" onClick={close}>Close</button>
          </div>
          <p className="lt-intro-more">Want more afterwards? <a href="/">Play the full game</a> with friends, with robots or on your own.</p>
        </Modal>
      ) : null}
    </>
  );
}
