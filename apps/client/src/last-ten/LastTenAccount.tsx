import { cleanPlayerName, shortPlayerName } from '@upndown/shared-types';
import { useEffect, useRef, useState } from 'react';
import { GoogleG } from '../auth/SignInCard.js';
import { useAuth } from '../auth/useAuth.js';
import type { AccountProps } from './host.js';

// Signing in on the puzzle's own page. It is the same account as in the full game.
export const LastTenAccount = ({ onUser, onNamed, solved, streak }: AccountProps): JSX.Element | null => {
  const auth = useAuth();
  const { status, userId, owner } = auth;
  const tell = useRef(onUser);
  tell.current = onUser;
  useEffect(() => {
    if (status === 'guest') tell.current(null);
    if (status === 'signedIn' && userId) tell.current(userId, owner);
  }, [status, userId, owner]);

  if (status === 'guest') {
    return (
      <section className="lt-account">
        <p>{streak > 1 ? `Keep your ${streak}-day run safe.` : solved > 0 ? 'Keep your results safe.' : 'Play on more than one device?'} Sign in to have your days everywhere and your name on the list.</p>
        <button type="button" className="lt-google" onClick={auth.signIn}><GoogleG /><span>Continue with Google</span></button>
      </section>
    );
  }
  if (status !== 'signedIn') return null;
  return (
    <section className="lt-account">
      <p>Signed in{auth.nameConfirmed && auth.playerName ? <> as <strong>{shortPlayerName(auth.playerName)}</strong></> : null}. Your days are kept with your account.</p>
      {auth.nameConfirmed ? null : <NameForm suggested={auth.playerName ?? ''} confirm={auth.confirmName} onNamed={onNamed} />}
      <button type="button" className="lt-link" onClick={() => { void auth.signOut(); }}>Sign out</button>
    </section>
  );
};

function NameForm({ suggested, confirm, onNamed }: { suggested: string; confirm: (name: string) => Promise<string | null>; onNamed: () => void }): JSX.Element {
  const [name, setName] = useState(suggested);
  const [failed, setFailed] = useState(false);
  const cleaned = cleanPlayerName(name);
  return (
    <form className="lt-name" onSubmit={(event) => {
      event.preventDefault();
      if (cleaned) void confirm(cleaned).then((saved) => { setFailed(saved === null); if (saved !== null) onNamed(); });
    }}>
      <label htmlFor="lt-name">Your name on the list, for everyone to see</label>
      <input id="lt-name" autoComplete="nickname" maxLength={32} value={name} onChange={(event) => setName(event.target.value)} />
      <button type="submit" className="lt-second" disabled={!cleaned}>Use this name</button>
      {failed ? <p role="alert">Could not save your name. Try again.</p> : null}
    </form>
  );
}
