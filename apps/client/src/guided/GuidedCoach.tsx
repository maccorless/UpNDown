import type { GameState } from '@upndown/shared-types';
import { useEffect, useRef, useState } from 'react';
import { choseDifferently, coachFor, type CoachView } from './coach.js';

// The coach beside the guided first game: what the moment is about, and the move to try next.
export function GuidedCoach({ state, playerId }: { state: GameState; playerId: string }): JSX.Element {
  const view = coachFor(state, playerId);
  const previous = useRef<{ state: GameState; view: CoachView } | null>(null);
  const [different, setDifferent] = useState(false);

  useEffect(() => {
    const last = previous.current;
    if (last && last.state !== state) setDifferent(choseDifferently(last.view, last.state, state));
    previous.current = { state, view };
  }, [state, view]);

  return (
    <aside className={`guided-coach guided-${view.topic}`} aria-label="Coach" aria-live="polite" data-testid="guided-coach" data-topic={view.topic}>
      <p className="guided-coach-title">Coach</p>
      {different ? <p className="guided-coach-note">You chose a different move. That is fine: any legal move is allowed.</p> : null}
      <p>{view.lesson}</p>
      {view.suggestion ? (
        <p className="guided-coach-move" data-testid="guided-move" data-card-id={view.suggestion.cardId ?? ''} data-pile-id={view.suggestion.pileId ?? ''}>
          {view.suggestion.text}
        </p>
      ) : null}
    </aside>
  );
}
