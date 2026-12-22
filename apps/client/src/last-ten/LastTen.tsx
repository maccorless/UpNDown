import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { lastTenCardSvg, lastTenClock, lastTenVerdict, type LastTenDay, type LastTenResult } from '@upndown/shared-types';
import { lastTenIsBackTen, lastTenPosition, lastTenStranded, lastTenStuck, type LastTenPile } from '@upndown/engine';
import type { LastTenHost } from './host.js';
import { useLastTen } from './useLastTen.js';
import './last-ten.css';

const NAMES = { up: 'Up', down: 'Down' } as const;
const GRADES = ['', 'Gentle', 'Easy', 'Medium', 'Tricky', 'Hard'] as const;

const whyNot = (pile: LastTenPile, top: number, card: number): string =>
  `${card} can't go on ${NAMES[pile]}. It takes ${pile === 'up' ? 'anything higher than' : 'anything lower than'} ${top}, or exactly ${pile === 'up' ? top - 10 : top + 10}.`;

function Arrow({ up }: { up: boolean }): JSX.Element {
  return <svg className="lt-arrow" viewBox="0 0 52 54" aria-hidden="true"><path d="M26 0 51 29H36V54H16V29H1Z" transform={up ? undefined : 'rotate(180 26 27)'} fill="currentColor" /></svg>;
}

export function LastTen({ host }: { host: LastTenHost }): JSX.Element {
  const { view, reload, start, play, takeBack, restart, nudge, share } = useLastTen(host);
  const [picked, setPicked] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [refused, setRefused] = useState<LastTenPile | null>(null);
  const [drag, setDrag] = useState<{ card: number; x: number; y: number; moved: boolean } | null>(null);
  const from = useRef({ x: 0, y: 0 });
  const piles = useRef<Record<LastTenPile, HTMLElement | null>>({ up: null, down: null });
  const { status, day, game } = view;

  if (status === 'loading') return <main className="lt lt-wait" aria-busy="true"><p>Dealing…</p></main>;
  if (status === 'failed' || !day || !game) {
    return (
      <main className="lt lt-wait">
        <p>Today&apos;s puzzle did not load.</p>
        <button type="button" className="lt-main" onClick={() => { void reload(); }}>Try again</button>
      </main>
    );
  }

  const playing = status === 'playing';
  const at = lastTenPosition(game);
  const stuck = playing && lastTenStuck(game);
  const stranded = playing ? lastTenStranded(at) : [];
  const warning = stranded.length > 0
    ? `${stranded.length === 1 ? `${stranded[0]} has` : `${stranded.slice(0, -1).join(', ')} and ${stranded.at(-1)} have`} no way onto a pile now.`
    : stuck ? 'Nothing fits. Take some back, or ask for a nudge.' : '';

  const drop = (card: number, pile: LastTenPile): void => {
    const top = at[pile];
    const step = game.wrong.length - game.plays.length;
    if (!play(card, pile)) {
      setNote(whyNot(pile, top, card));
      setRefused(pile);
      setTimeout(() => setRefused(null), 400);
      return;
    }
    setPicked(null);
    setNote(lastTenIsBackTen(pile, top, card) ? `Back ten on ${NAMES[pile]}!` : step === 1 ? '' : `${step - 1} to go.`);
  };
  const pileUnder = (x: number, y: number): LastTenPile | null =>
    (['up', 'down'] as const).find((p) => {
      const r = piles.current[p]?.getBoundingClientRect();
      return r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    }) ?? null;

  const down = (event: PointerEvent, card: number): void => {
    if (event.button !== 0) return;
    from.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ card, x: 0, y: 0, moved: false });
  };
  const moveTo = (event: PointerEvent): void => {
    if (!drag) return;
    const x = event.clientX - from.current.x;
    const y = event.clientY - from.current.y;
    setDrag({ ...drag, x, y, moved: drag.moved || Math.hypot(x, y) > 8 });
  };
  const up = (event: PointerEvent): void => {
    if (!drag) return;
    const pile = drag.moved ? pileUnder(event.clientX, event.clientY) : null;
    if (pile) drop(drag.card, pile);
    setDrag(null);
  };
  // A tap (or Enter) picks the card up; the click that ends a drag does not.
  const pick = (card: number): void => {
    setPicked(picked === card ? null : card);
    setNote(picked === card ? '' : `${card}: Up or Down?`);
  };

  const pileButton = (pile: LastTenPile): JSX.Element => {
    const top = at[pile];
    const run = game.plays.filter((p) => p.pile === pile).map((p) => p.card);
    const trail = [game.puzzle[pile], ...run].slice(0, -1).slice(-5);
    return (
      <button
        type="button"
        ref={(el) => { piles.current[pile] = el; }}
        className={`lt-pile lt-${pile}${refused === pile ? ' lt-no' : ''}${picked !== null || drag?.moved ? ' lt-open' : ''}`}
        disabled={!playing}
        onClick={() => { if (picked === null) setNote('Pick a front card first.'); else drop(picked, pile); }}
        aria-label={playing ? `${NAMES[pile]} pile, showing ${top}${picked !== null ? `. Play ${picked} here` : ''}` : `${NAMES[pile]} pile`}
      >
        <span className="lt-pile-name"><Arrow up={pile === 'up'} />{NAMES[pile]}</span>
        <span key={run.length} className="lt-card lt-top">{status === 'ready' ? '' : top}</span>
        <span className="lt-trail" aria-hidden="true">{status === 'ready' ? '' : trail.join('  ')}</span>
      </button>
    );
  };

  return (
    <main className="lt">
      <header className="lt-head">
        <h1>Last Ten</h1>
        <p>No. {day.no} <span aria-hidden="true">·</span> {GRADES[day.grade]}</p>
        <p className="lt-clock" role="timer" aria-label={`Time ${lastTenClock(view.seconds)}`}>{lastTenClock(view.seconds)}</p>
      </header>

      <section className="lt-piles" aria-label="Piles">{pileButton('up')}{pileButton('down')}</section>

      {status === 'ready' ? (
        <section className="lt-cover">
          {host.friend ? <p className="lt-friend">A friend {host.friend.no === day.no ? 'solved this' : `solved No. ${host.friend.no}`} in <strong>{lastTenClock(host.friend.seconds)}</strong>. {host.friend.no === day.no ? 'Beat that.' : 'Today\'s is new.'}</p> : null}
          <ul>
            <li>Play all ten cards. Only the front card of each stack can move.</li>
            <li><b>Up</b> takes a higher card. <b>Down</b> takes a lower one.</li>
            <li>Either pile also takes a card <b>exactly 10 back</b>: 57 on Up can go to 47.</li>
            <li>There is exactly one answer, and no luck: weigh what each play leaves you.</li>
          </ul>
          <button type="button" className="lt-main" onClick={start} data-testid="lt-start">{view.begun ? 'Carry on' : 'Start'}</button>
          {view.streak > 0 ? <p className="lt-small">{view.streak === 1 ? 'You solved yesterday\'s. Make it two in a row.' : `${view.streak} days in a row so far.`}</p> : null}
        </section>
      ) : null}

      {playing ? (
        <>
          <section className="lt-stacks" aria-label="Stacks">
            {at.stacks.map((stack, s) => (
              <div className="lt-stack" key={s} style={{ '--size': game.puzzle.stacks[s]!.length } as CSSProperties}>
                {stack.slice(1).reverse().map((card) => <span key={card} className={`lt-back${stranded.includes(card) ? ' lt-stranded' : ''}`}>{card}</span>)}
                {stack.length > 0 ? (
                  <button
                    key={stack[0]}
                    type="button"
                    className={`lt-card lt-front${picked === stack[0] ? ' lt-picked' : ''}${stranded.includes(stack[0]!) ? ' lt-stranded' : ''}${drag?.moved && drag.card === stack[0] ? ' lt-dragged' : ''}`}
                    style={drag?.moved && drag.card === stack[0] ? { transform: `translate(${drag.x}px, ${drag.y}px)` } : undefined}
                    aria-pressed={picked === stack[0]}
                    aria-label={`${stack[0]}${stack.length > 1 ? `, then ${stack.slice(1).join(', ')} behind it` : ''}`}
                    onPointerDown={(e) => down(e, stack[0]!)}
                    onPointerMove={moveTo}
                    onPointerUp={up}
                    onPointerCancel={() => setDrag(null)}
                    onClick={(e) => { if (e.detail === 0 || Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) <= 8) pick(stack[0]!); }}
                  >{stack[0]}</button>
                ) : <span className="lt-gone" aria-label="Empty stack" />}
              </div>
            ))}
          </section>
          <p className="lt-note" role="status">{warning || note}</p>
          <div className="lt-tools">
            <button type="button" disabled={game.plays.length === 0} onClick={() => { takeBack(); setPicked(null); setNote(''); }}>Take back</button>
            <button type="button" disabled={game.plays.length === 0} onClick={() => { restart(); setPicked(null); setNote(''); }}>Start over</button>
            <button type="button" disabled={game.plays.length === 0} onClick={() => {
              const back = nudge();
              setPicked(null);
              setNote(back === 0 ? 'You\'re on the right track.' : `Took back ${back}. Everything left is right.`);
            }}>Nudge</button>
          </div>
        </>
      ) : null}

      {status === 'done' && view.result ? <Done host={host} day={day} result={view.result} streak={view.streak} nextAt={view.nextAt} share={share} onNew={() => { void reload(); }} /> : null}
      {host.foot ? <footer className="lt-foot">{host.foot}</footer> : null}
    </main>
  );
}

function Done({ host, day, result, streak, nextAt, share, onNew }: {
  host: LastTenHost; day: LastTenDay; result: LastTenResult; streak: number; nextAt: number;
  share: () => Promise<'shared' | 'copied' | 'failed' | 'cancelled'>; onNew: () => void;
}): JSX.Element {
  const [said, setSaid] = useState('');
  const [left, setLeft] = useState(() => nextAt - Date.now());
  const main = useRef<HTMLButtonElement>(null);
  useEffect(() => { main.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { host.prepare?.(day, result); }, [host, day, result]);
  useEffect(() => {
    const timer = setInterval(() => setLeft(nextAt - Date.now()), 1000);
    return () => clearInterval(timer);
  }, [nextAt]);
  const friend = host.friend && host.friend.no === day.no ? host.friend : null;
  const hours = Math.floor(left / 3_600_000);
  const minutes = Math.floor((left % 3_600_000) / 60_000);
  return (
    <section className="lt-done" data-testid="lt-done">
      <h2>{lastTenClock(result.seconds)}. {lastTenVerdict(result)}.</h2>
      {friend ? <p>{result.seconds < friend.seconds ? `You beat your friend's ${lastTenClock(friend.seconds)}.` : `Your friend's ${lastTenClock(friend.seconds)} stands.`}</p> : null}
      {/* Numbers and fixed phrases only: see lastTenCardSvg. */}
      <div className="lt-picture" role="img" aria-label={`Your result: ${lastTenClock(result.seconds)}, ${lastTenVerdict(result)}`} dangerouslySetInnerHTML={{ __html: lastTenCardSvg(day, result, host.where) }} />
      <button type="button" ref={main} className="lt-main" data-testid="lt-share" onClick={() => {
        void share().then((how) => setSaid({ copied: 'Copied, with the link. Paste it anywhere.', shared: '', cancelled: '', failed: 'That did not work here. Try again.' }[how]));
      }}>{host.shareLabel}</button>
      <p className="lt-note" role="status">{said}</p>
      {host.next ?? <p className="lt-next">
        {streak > 1 ? <strong>{streak} days in a row. </strong> : null}
        {left > 0 ? `Next puzzle in ${hours > 0 ? `${hours} h ` : ''}${minutes} min.` : <button type="button" className="lt-link" onClick={onNew}>The next puzzle is here. Play it</button>}
      </p>}
      {host.after?.(day, result)}
    </section>
  );
}
