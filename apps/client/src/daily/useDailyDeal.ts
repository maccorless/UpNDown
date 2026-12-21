import { gameScore } from '@upndown/profile';
import { dailyDateOf, dailyDateOfRun, dailyLabel, dailyShareBeaten, dailySpreadSchema, deckSizeOf, type GameState } from '@upndown/shared-types';
import { useCallback, useEffect, useState } from 'react';
import { dailyStreak, readDaily, writeDaily, type DailyRecord } from './daily-store.js';

export interface DailyView {
  date: string;
  label: string;
  // Today's score, once played (or left). Null before.
  score: number | null;
  streak: number;
  // The share of signed-in players today's score beat, 0 to 1. Null until played, or when nobody is counted yet.
  beaten: number | null;
}

interface Options {
  signedIn: boolean;
  // The solitaire game on screen and its run id: a Daily Deal game's run id carries its date.
  state: GameState | null;
  runId: string;
  nowMs?: () => number;
}

const cardsLeftOf = (state: GameState): number => state.drawPile.length + state.players.reduce((sum, p) => sum + p.hand.length, 0);

// Sends the day's plays; the server replays them and works out the score.
async function sendPlays(date: string, plays: [string, number][]): Promise<boolean> {
  try {
    const response = await fetch('/api/me/daily', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date, plays })
    });
    // 400 means the day is too old to take (or the plays were refused): keep it from being sent again.
    return response.ok || response.status === 400;
  } catch {
    return false;
  }
}

async function fetchSpread(date: string): Promise<number[] | null> {
  try {
    const response = await fetch(`/api/daily/${date}`, { credentials: 'same-origin' });
    if (!response.ok) return null;
    const body = dailySpreadSchema.safeParse(await response.json());
    return body.success ? body.data.spread : null;
  } catch {
    return null;
  }
}

// The Daily Deal for this browser: today's date and score, the streak, the share beaten, and how to finish the day's game.
export function useDailyDeal({ signedIn, state, runId, nowMs = Date.now }: Options): DailyView & { finishLeft: () => void } {
  const [record, setRecord] = useState<DailyRecord>(readDaily);
  const [spread, setSpread] = useState<number[] | null>(null);
  const today = dailyDateOf(nowMs());

  const save = useCallback((date: string, score: number, plays: [string, number][] | undefined) => {
    setRecord((now) => {
      if (now[date]) return now;
      const next = { ...now, [date]: { score, ...(plays ? { plays } : {}) } };
      writeDaily(next, nowMs());
      return next;
    });
  }, [nowMs]);

  // A finished Daily Deal game keeps its score (the first one: a day is played once).
  const playingDate = dailyDateOfRun(runId);
  const phase = state?.gamePhase;
  useEffect(() => {
    if (!playingDate || !state || (phase !== 'won' && phase !== 'lost')) return;
    const score = gameScore({ outcome: phase, cardsTotal: deckSizeOf(state.settings), cardsLeft: cardsLeftOf(state) });
    if (score !== null) save(playingDate, score, state.playLog);
  }, [playingDate, phase, state, save]);

  // Leaving the day's game before the end counts as finishing it, with the cards still left.
  const finishLeft = useCallback(() => {
    if (!playingDate || !state || state.gamePhase !== 'playing') return;
    const score = gameScore({ outcome: 'lost', cardsTotal: deckSizeOf(state.settings), cardsLeft: cardsLeftOf(state) });
    if (score !== null) save(playingDate, score, state.playLog);
  }, [playingDate, state, save]);

  // Signed in, scores not yet sent go to the server (today's and yesterday's: older days are not taken).
  useEffect(() => {
    if (!signedIn) return;
    // A day saved before plays were kept cannot be checked, so it stays on this device only.
    const unsent = Object.entries(record).filter(([date, entry]) => !entry.sent && entry.plays && date >= dailyDateOf(nowMs() - 86_400_000));
    if (unsent.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const [date, entry] of unsent) {
        if (!(await sendPlays(date, entry.plays!)) || cancelled) continue;
        setRecord((now) => {
          const next = { ...now, [date]: { ...now[date]!, sent: true } };
          writeDaily(next, nowMs());
          return next;
        });
      }
      if (!cancelled) setSpread(await fetchSpread(today));
    })();
    return () => { cancelled = true; };
  }, [signedIn, record, today, nowMs]);

  const score = record[today]?.score ?? null;
  useEffect(() => {
    if (score === null) return;
    let cancelled = false;
    void fetchSpread(today).then((next) => { if (!cancelled) setSpread(next); });
    return () => { cancelled = true; };
  }, [score, today]);

  return {
    date: today,
    label: dailyLabel(today),
    score,
    streak: dailyStreak(record, today),
    beaten: score !== null && spread ? dailyShareBeaten(spread, score) : null,
    finishLeft
  };
}
