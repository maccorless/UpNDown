import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { lastTenCardSvg, lastTenClock, lastTenVerdict, type LastTenBoard, type LastTenDay, type LastTenResult } from '@upndown/shared-types';
import { afterLastTenPlay, countLastTenBackTens, lastTenIsBackTen, lastTenPosition, lastTenStranded, lastTenStuck, type LastTenPile } from '@upndown/engine';
import type { LastTenHost } from './host.js';
import { useLastTen } from './useLastTen.js';
import { PRACTICE, usePractice } from './usePractice.js';
import { Board, Days, ordinal } from './LastTenDays.js';
import './last-ten.css';

const NAMES = { up: 'Up', down: 'Down' } as const;
const GRADES = ['', 'Gentle', 'Easy', 'Medium', 'Tricky', 'Hard'] as const;

const whyNot = (pile: LastTenPile, top: number, card: number): string =>
  `${card} can't go on ${NAMES[pile]}. It takes ${pile === 'up' ? 'anything higher than' : 'anything lower than'} ${top}, or exactly ${pile === 'up' ? top - 10 : top + 10}.`;

const dayName = (date: string): string => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

function Arrow({ up }: { up: boolean }): JSX.Element {
  return <svg className="lt-arrow" viewBox="0 0 52 54" aria-hidden="true"><path d="M26 0 51 29H36V54H16V29H1Z" transform={up ? undefined : 'rotate(180 26 27)'} fill="currentColor" /></svg>;
}

const focusOnce = (el: HTMLButtonElement | null): void => el?.focus({ preventScroll: true });

export function LastTen({ host }: { host: LastTenHost }): JSX.Element {
  const live = useLastTen(host);
  const practice = usePractice();
  const { view, reload, open, user, named, start, share } = live;
  // The day's own puzzle waits underneath while a practice game is on the board.
  const { play, takeBack, restart, nudge } = practice.game ? practice : live;
  const [picked, setPicked] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [asked, setAsked] = useState(false);
  const [owner, setOwner] = useState(false);
  const [refused, setRefused] = useState<LastTenPile | null>(null);
  const [drag, setDrag] = useState<{ card: number; x: number; y: number; moved: boolean } | null>(null);
  const from = useRef({ x: 0, y: 0 });
  const piles = useRef<Record<LastTenPile, HTMLElement | null>>({ up: null, down: null });
  const practising = practice.game !== null;
  const status = !practising ? view.status : practice.solved ? 'done' : 'playing';
  const day = practising ? PRACTICE : view.day;
  const game = practice.game ?? view.game;

  if (status === 'loading') return <main className="lt lt-wait" aria-busy="true"><p>Dealing…</p></main>;
  if (status === 'failed' || !day || !game) {
    return (
      <main className="lt lt-wait">
        <p>Today&apos;s puzzle did not load.</p>
        <button type="button" className="lt-main" onClick={reload}>Try again</button>
      </main>
    );
  }

  const playing = status === 'playing';
  const old = !practising && day.no !== view.today;
  const clear = (): void => { setPicked(null); setNote(''); setAsked(false); window.scrollTo(0, 0); };
  const goTo = async (no: number): Promise<boolean> => {
    const opened = await open(no);
    if (opened) clear();
    return opened;
  };
  const leavePractice = (): void => { practice.leave(); clear(); };
  // Offered until a first puzzle is finished.
  const newHere = Object.keys(view.save.done).length + Object.keys(view.save.late).length === 0;
  // Signing in stays here, unseen, during a game: who is playing may only be known by then.
  const below = host.Account || host.past ? (
    <div className="lt-below" hidden={playing || practising}>
      {host.Account ? <host.Account onUser={(id, isOwner = false) => { setOwner(isOwner); void user(id); }} onNamed={named} solved={Object.keys(view.save.done).length} streak={view.streak} /> : null}
      {host.past && !playing && !practising ? <Days save={view.save} today={view.today} open={day.no} onOpen={goTo} /> : null}
    </div>
  ) : null;
  const at = lastTenPosition(game);
  const stuck = playing && lastTenStuck(game);
  const stranded = playing ? lastTenStranded(at) : [];
  // When nothing fits, that is the news. Before then, the reply to what was just tried comes ahead of the standing warning.
  const said = stuck ? 'No card fits now. Take some back, or press Check to undo the wrong plays.'
    : note || (stranded.length > 0 ? `${stranded.length === 1 ? stranded[0] : `${stranded.slice(0, -1).join(', ')} and ${stranded.at(-1)}`} can't be played any more. Take back to save ${stranded.length === 1 ? 'it' : 'them'}.` : '');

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
    const next = afterLastTenPlay(at, { card, pile });
    // A play that strands a card says so instead.
    setNote(lastTenStranded(next).length > 0 ? '' : lastTenIsBackTen(pile, top, card) ? `10-back on ${NAMES[pile]}!` : step === 1 ? '' : `${step - 1} to go.`);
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
  // A tap (or Enter) picks the card up; the click that ends a drag does not, and the second of a double click does not put it back.
  const pick = (card: number): void => {
    setPicked(picked === card ? null : card);
    setNote(picked === card ? '' : `Where does ${card} go?`);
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
    <main className={`lt${status === 'done' ? '' : ` lt-${status}`}`}>
      <header className="lt-head">
        <h1>UpNDown Daily</h1>
        <p>{practising ? 'Practice' : `No. ${day.no}`} {old ? <><span aria-hidden="true">·</span> {dayName(day.date)} </> : null}<span aria-hidden="true">·</span> {GRADES[day.grade]}</p>
        {practising ? null : <p className="lt-clock" role="timer" aria-label={`Time ${lastTenClock(view.seconds)}`}>{lastTenClock(view.seconds)}</p>}
        {owner && !playing && !practising ? <a className="lt-stats" href="/daily/stats">Stats</a> : null}
      </header>

      <section className="lt-piles" aria-label="Piles">{pileButton('up')}{pileButton('down')}</section>

      {status === 'ready' ? (
        <section className="lt-cover">
          {host.friend ? <p className="lt-friend">Your friend solved {host.friend.no === day.no ? 'today\'s card puzzle' : `card puzzle No. ${host.friend.no}`} in <strong>{lastTenClock(host.friend.seconds)}</strong>. {host.friend.no === day.no ? 'Can you beat it?' : 'Today\'s is new. Can you solve it?'} No sign-up.</p> : null}
          {view.board?.top[0] ? <p className="lt-friend">Fastest {old ? 'that day' : 'today'}: <strong>{view.board.top[0].me ? 'you' : view.board.top[0].name ?? 'a guest'}, {lastTenClock(view.board.top[0].seconds)}</strong></p> : null}
          <ul>
            <li>Play all ten cards onto the two piles. Only the front card of each stack can move.</li>
            <li><b>Up</b> takes any higher card. <b>Down</b> takes any lower card.</li>
            <li><b>One exception, the 10-back:</b> Up at 57 also takes 47. Down at 30 also takes 40.</li>
            <li>One answer, no luck: look at what each play leaves you.</li>
          </ul>
          <button type="button" className="lt-main" onClick={() => { start(); window.scrollTo(0, 0); }} data-testid="lt-start">{view.begun ? 'Carry on' : 'Start'}</button>
          {newHere && !old && !view.begun ? (
            <div className="lt-try">
              <button type="button" className="lt-second" onClick={() => { practice.start(); clear(); }} data-testid="lt-practice">Try a practice game first</button>
              <p className="lt-small">An easy one. No clock, and nothing is kept.</p>
            </div>
          ) : null}
          {host.place === 'site' ? <p className="lt-small">Easiest on Monday, hardest on Sunday: our tribute to the New York Times crossword.</p> : null}
          {old ? <p className="lt-small">A missed day fills your calendar. It does not count for your days in a row or the top five, but you will see where you would have placed. <button type="button" className="lt-link" onClick={() => { void goTo(view.today); }}>Back to today</button></p> : null}
          {view.board ? <Board board={view.board} old={old} /> : null}
          {!old && view.streak > 0 ? <p className="lt-small">{view.streak === 1 ? 'You solved yesterday\'s. Make it two in a row.' : `${view.streak} days in a row so far.`}</p> : null}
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
                    onClick={(e) => { if (e.detail > 1) return; if (e.detail === 0 || Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) <= 8) pick(stack[0]!); }}
                  >{stack[0]}</button>
                ) : <span className="lt-gone" aria-label="Empty stack" />}
              </div>
            ))}
          </section>
          <p className="lt-note" role="status">{said}</p>
          <div className="lt-tools">
            <button type="button" disabled={game.plays.length === 0} onClick={() => { takeBack(); setPicked(null); setNote(''); }}>Take back</button>
            <button type="button" disabled={game.plays.length === 0} onClick={() => { restart(); setPicked(null); setNote(''); }}>Start over</button>
            <button type="button" disabled={game.plays.length === 0} onClick={() => {
              setPicked(null);
              if (!practising && game.nudges === 0 && !asked) {
                setAsked(true);
                setNote('This undoes any wrong plays, and your result will say you checked. Press again to check.');
                return;
              }
              const back = nudge();
              setNote(back === 0 ? `All right so far. ${game.wrong.length - game.plays.length} to go.` : `Undid ${back} play${back === 1 ? '' : 's'}. The rest ${game.plays.length - back === 1 ? 'is' : 'are'} right.`);
            }}>{asked && game.nudges === 0 ? 'Check now' : 'Check'}</button>
          </div>
          <p className="lt-rules"><b>Up:</b> higher, or exactly 10 lower. <b>Down:</b> lower, or exactly 10 higher.</p>
          {old ? <p className="lt-small"><button type="button" className="lt-link" onClick={() => { void goTo(view.today); }}>Back to today</button></p> : null}
          {practising ? <p className="lt-small"><button type="button" className="lt-link" onClick={leavePractice}>Leave practice</button></p> : null}
        </>
      ) : null}

      {practising && status === 'done' ? (
        <section className="lt-done" data-testid="lt-practised">
          <h2>You solved it.</h2>
          <p>That is the whole game. Today&apos;s puzzle works the same way, with a clock that starts when you press Start.</p>
          <button type="button" className="lt-main" ref={focusOnce} onClick={leavePractice}>Go to today&apos;s puzzle</button>
          <p><button type="button" className="lt-link" onClick={() => { practice.start(); clear(); }}>Practise again</button></p>
        </section>
      ) : null}
      {!practising && status === 'done' && view.result ? <Done host={host} day={day} result={view.result} streak={view.streak} nextAt={view.nextAt} share={share} onNew={reload} old={old} board={view.board} onToday={() => { void goTo(view.today); }} /> : null}
      {below}
      {host.foot ? <footer className="lt-foot">{host.foot}</footer> : null}
    </main>
  );
}

function Done({ host, day, result, streak, nextAt, share, onNew, old, board, onToday }: {
  host: LastTenHost; day: LastTenDay; result: LastTenResult; streak: number; nextAt: number;
  share: () => Promise<'shared' | 'copied' | 'failed' | 'cancelled'>; onNew: () => void;
  old: boolean; board: LastTenBoard | null; onToday: () => void;
}): JSX.Element {
  const [said, setSaid] = useState('');
  const [byHand, setByHand] = useState(false);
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
      {board?.mine && 'place' in board.mine ? <p className="lt-place">{board.mine.place === 1 ? 'Fastest' : `${ordinal(board.mine.place)} fastest`} {old ? 'that day' : 'today'}, with no help.</p> : null}
      {board?.mine && 'bar' in board.mine && board.mine.would ? <p className="lt-place">You would have been {board.mine.would === 1 ? 'the fastest' : `${ordinal(board.mine.would)} fastest`} that day.</p> : null}
      {friend ? <p>{result.seconds < friend.seconds ? `You beat your friend's ${lastTenClock(friend.seconds)}.` : `Your friend's ${lastTenClock(friend.seconds)} stands.`}</p> : null}
      {/* Numbers and fixed phrases only: see lastTenCardSvg. */}
      <div className="lt-picture" role="img" aria-label={`Your result: ${lastTenClock(result.seconds)}, ${lastTenVerdict(result)}`} dangerouslySetInnerHTML={{ __html: lastTenCardSvg(day.no, result, countLastTenBackTens(day), host.where) }} />
      <button type="button" ref={main} className="lt-main" data-testid="lt-share" onClick={() => {
        void share().then((how) => {
          const field = how === 'failed' && host.shareText !== undefined;
          setByHand(field);
          setSaid({ copied: 'Copied, with the link. Paste it anywhere.', shared: '', cancelled: '', failed: field ? 'This page may not copy here. Copy it yourself:' : 'That did not work here. Try again.' }[how]);
        });
      }}>{host.shareLabel}</button>
      <p className="lt-note" role="status">{said}</p>
      {byHand && host.shareText ? <textarea className="lt-by-hand" readOnly rows={3} aria-label="Your result, to copy" value={host.shareText(result)} ref={(el) => el?.select()} onFocus={(e) => e.currentTarget.select()} /> : null}
      {board ? <Board board={board} old={old} /> : null}
      {old ? <button type="button" className="lt-second" onClick={onToday}>Back to today&apos;s puzzle</button> : host.next ?? <p className="lt-next">
        {streak > 1 ? <strong>{streak} days in a row. </strong> : null}
        {left > 0 ? `${streak > 1 ? `No. ${day.no + 1} keeps it going, in` : `Solve tomorrow's to start a run. No. ${day.no + 1} opens in`} ${hours > 0 ? `${hours} h ` : ''}${minutes} min.` : <button type="button" className="lt-link" onClick={onNew}>The next puzzle is here. Play it</button>}
      </p>}
      {host.after?.(day, result)}
    </section>
  );
}
