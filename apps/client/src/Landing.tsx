import { shortPlayerName } from '@upndown/shared-types';
import { useState } from 'react';
import { Modal } from './Modal.js';
import { RejoinNotice } from './RejoinNotice.js';
import { SignInCard } from './auth/SignInCard.js';
import { describeAge, type SaveSummary } from './solitaire-save.js';
import { dailyRunId } from '@upndown/shared-types';
import { dailyShareText } from './daily/daily-store.js';
import type { DailyView } from './daily/useDailyDeal.js';
import type { SeatOffer } from './useSavedSeat.js';
import type { AuthState } from './auth/useAuth.js';

// The staged entrance plays once per page load. Coming back to the landing from a game must not replay it.
let introPlayed = false;

// A little pile: the numbers a pile counts through, so each card says what you will be playing.
function Chips({ values, direction }: { values: number[]; direction: 'up' | 'down' }): JSX.Element {
  return (
    <span className={`chips chips-${direction}`} aria-hidden="true">
      {values.map((value, index) => (
        <span key={value} className="chip" style={{ '--i': index } as React.CSSProperties}>{value}</span>
      ))}
    </span>
  );
}

interface LandingProps {
  auth: AuthState;
  firstVisit: boolean;
  // Starts a new solitaire game.
  onSolitaire: () => void;
  // Solitaire games saved on this device that no other tab has open, and how to pick one up or throw it away.
  solitaireSaves: SaveSummary[];
  onResumeSolitaire: (runId: string) => void;
  onDiscardSolitaire: (runId: string) => void;
  onMultiplayer: () => void;
  // Games being played that this browser still has a seat in and no other tab has open, and how to go back to one.
  rejoinSeats: SeatOffer[];
  onRejoin: (seatKey: string) => void;
  // Today's Daily Deal, and how to play it (or go back to it). Absent: no Daily Deal card.
  daily?: DailyView | undefined;
  onDaily?: (() => void) | undefined;
  // The guided first game, offered once. Absent: not offered.
  onGuided?: (() => void) | undefined;
  onDismissGuided?: (() => void) | undefined;
}

export function Landing({ auth, firstVisit, onSolitaire, solitaireSaves, onResumeSolitaire, onDiscardSolitaire, onMultiplayer, rejoinSeats, onRejoin, daily, onDaily, onGuided, onDismissGuided }: LandingProps): JSX.Element {
  const [enter] = useState(() => {
    const first = !introPlayed;
    introPlayed = true;
    return first;
  });

  const [discarding, setDiscarding] = useState<SaveSummary | null>(null);

  return (
    <section className={`landing-hero${enter ? ' landing-enter' : ''}`} aria-label="Choose how to play">
      <p className="hero-tagline">A cooperative card game. Win together or lose together.</p>

      <RejoinNotice seats={rejoinSeats} onRejoin={onRejoin} />

      <div className="mode-cards">
        <button type="button" className="mode-card" onClick={onSolitaire} data-testid="mode-solitaire">
          <Chips values={[1, 34, 67]} direction="up" />
          <span className="mode-card-title">Solitaire</span>
          <span className="mode-card-desc">Play on your own. No sign-in, no waiting.</span>
        </button>
        <button type="button" className="mode-card mode-card-primary" onClick={onMultiplayer} data-testid="mode-multiplayer">
          <Chips values={[100, 66, 33]} direction="down" />
          <span className="mode-card-title">Multiplayer</span>
          <span className="mode-card-desc">Host a table or join friends, or play solo with robots. 2 to 6 players.</span>
        </button>
      </div>

      {onGuided ? (
        <p className="guided-offer" data-testid="guided-offer">
          New here?{' '}
          <button type="button" className="link-action" onClick={onGuided} data-testid="guided-start">Play a guided game</button>
          {onDismissGuided ? <>{' '}<button type="button" className="link-action" onClick={onDismissGuided}>No thanks</button></> : null}
        </p>
      ) : null}

      {/* A page of its own (last-ten.html), so a link, not a screen of this app. */}
      <a className="daily-card last-ten-card" href="/last-ten" data-testid="last-ten-link">
        <span className="daily-card-title">Last Ten · today&apos;s puzzle</span>
        <span className="daily-card-desc">Ten cards, two piles, one answer. About two minutes.</span>
      </a>

      {daily && onDaily ? (
        <DailyCard daily={daily} inProgress={solitaireSaves.some((save) => save.runId === dailyRunId(daily.date))} onPlay={onDaily} />
      ) : null}

      {/* Today's Daily Deal, left part-way, is picked up from its own card, and cannot be thrown away to play it again. */}
      {solitaireSaves.filter((save) => !daily || save.runId !== dailyRunId(daily.date)).map((save) => (
        <p className="resume-note" key={save.runId} data-testid="solitaire-save">
          Solitaire game saved on this device: {save.cardsLeft} cards left, {describeAge(save.savedAtMs)}.{' '}
          <button type="button" className="link-action" onClick={() => onResumeSolitaire(save.runId)} data-testid="continue-solitaire">Continue</button>
          {' '}
          <button type="button" className="link-action" onClick={() => setDiscarding(save)}>Discard</button>
        </p>
      ))}

      <div className="account-strip">
        <SignInCard auth={auth} />
        {auth.status === 'signedIn' ? (
          <p className="welcome">
            Welcome back, <strong>{auth.playerName ? shortPlayerName(auth.playerName) : 'player'}</strong>.
          </p>
        ) : null}
      </div>

      {discarding ? (
        // Discarding a saved game is not undoable, so it takes a second, deliberate step. Cancel is where focus starts.
        <Modal className="panel end-game-confirm-modal" dismiss="esc" label="discard a saved solitaire game" onClose={() => setDiscarding(null)}>
          <h2>Discard this game?</h2>
          <p>Your saved game, with {discarding.cardsLeft} cards left, will be thrown away.</p>
          <div className="button-row">
            <button type="button" className="secondary" data-autofocus onClick={() => setDiscarding(null)}>Keep my saved game</button>
            <button type="button" className="danger" onClick={() => { onDiscardSolitaire(discarding.runId); setDiscarding(null); }}>Discard</button>
          </div>
        </Modal>
      ) : null}

      {firstVisit ? <p className="landing-hint">First time here? Open How to Play above.</p> : null}
    </section>
  );
}

// The Daily Deal: one deal a day, the same for everyone, played once. Before it is played, a button; after, the score, the
// share of signed-in players it beat, the streak and a "Copy result" button.
function DailyCard({ daily, inProgress, onPlay }: { daily: DailyView; inProgress: boolean; onPlay: () => void }): JSX.Element {
  const [copied, setCopied] = useState(false);
  const streak = daily.streak > 1 ? `${daily.streak} days in a row` : null;
  if (daily.score === null) {
    return (
      <button type="button" className="daily-card" onClick={onPlay} data-testid="daily-play">
        <span className="daily-card-title">Daily Deal · {daily.label}</span>
        <span className="daily-card-desc">
          {inProgress ? 'Continue today\'s deal.' : 'Today\'s deal, the same for everyone. One try, no undo, no cheats.'}
          {streak ? ` ${streak}.` : ''}
        </span>
      </button>
    );
  }
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(dailyShareText(daily.label, daily.score!));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard (an old browser, or permission refused): nothing to do.
    }
  };
  return (
    <div className="daily-card daily-card-done" data-testid="daily-done">
      <span className="daily-card-title">Daily Deal · {daily.label}: <strong>{daily.score}/100</strong></span>
      <span className="daily-card-desc">
        {daily.beaten !== null ? `You beat ${Math.round(daily.beaten * 100)}% of signed-in players today. ` : ''}
        {streak ? `${streak}. ` : ''}A new deal comes at midnight UTC.
      </span>
      <button type="button" className="link-action" onClick={() => { void copy(); }} data-testid="daily-copy">{copied ? 'Copied' : 'Copy result'}</button>
    </div>
  );
}
