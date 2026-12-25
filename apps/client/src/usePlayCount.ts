import { dailyDateOfRun, levelOf, type CountedEvent, type GameState, type PlayCount } from '@upndown/shared-types';
import { useEffect, useRef } from 'react';
import { isGuidedRun } from './guided/index.js';

function send(count: PlayCount): void {
  try {
    void fetch('/api/play-count', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(count) }).catch(() => undefined);
  } catch { /* counting never gets in the way of a game */ }
}

// Adds a solitaire game to the site's anonymous totals: once when its first card is played, once when it is won or lost. It says the
// kind of game, the level and what happened: no name, no number and no cards. The server counts games at tables itself.
// `on` is false until it is known whether the site has accounts, and on a site without them, which has nowhere to count.
export function usePlayCount({ on, active, state, runId }: { on: boolean; active: boolean; state: GameState; runId: string }): void {
  // A saved game comes back with cards played, or finished: that was counted when it happened.
  const run = useRef<{ id: string; started: boolean; ended: boolean } | null>(null);
  const phase = state.gamePhase;
  const begun = Object.values(state.statistics.players).some((p) => p.cardsPlayed > 0);
  useEffect(() => {
    if (!active) { run.current = null; return; }
    if (run.current?.id !== runId) run.current = { id: runId, started: begun, ended: phase !== 'playing' };
    if (!on) return;
    const seen = run.current;
    const say = (event: CountedEvent): void => {
      send({ kind: dailyDateOfRun(runId) ? 'daily' : isGuidedRun(runId) ? 'guided' : 'solitaire', event, level: levelOf(state.settings, true) ?? 'custom' });
    };
    if (begun && !seen.started) { seen.started = true; say('start'); }
    if ((phase === 'won' || phase === 'lost') && !seen.ended) { seen.ended = true; say(phase); }
  }, [on, active, runId, begun, phase, state.settings]);
}
