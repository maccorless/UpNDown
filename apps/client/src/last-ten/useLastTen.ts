import { useCallback, useEffect, useRef, useState } from 'react';
import { packLastTenResult, type LastTenDay, type LastTenEvent, type LastTenResult } from '@upndown/shared-types';
import { lastTenResult, lastTenSolved, newLastTen, nudgeLastTen, playLastTen, restartLastTen, solveLastTen, takeBackLastTen, type LastTenGame, type LastTenPile } from '@upndown/engine';
import type { LastTenHost } from './host.js';
import { emptySave, lastTenStreak, mergeSaves, readSave, resultOf, savedGame, writeSave, type LastTenSave } from './save.js';

export interface LastTenView {
  status: 'loading' | 'failed' | 'ready' | 'playing' | 'done';
  day: LastTenDay | null;
  game: LastTenGame | null;
  result: LastTenResult | null;
  seconds: number;
  streak: number;
  nextAt: number;
  begun: boolean;
}

// A game still going when its day ends may be finished this much later and count for that day.
const GRACE_MS = 60 * 60_000;

// The day's game, its clock (which runs only while the page is in view), and what is saved.
export function useLastTen(host: LastTenHost) {
  const [status, setStatus] = useState<LastTenView['status']>('loading');
  const [day, setDay] = useState<LastTenDay | null>(null);
  const [game, setGame] = useState<LastTenGame | null>(null);
  const [result, setResult] = useState<LastTenResult | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [nextAt, setNextAt] = useState(0);
  const save = useRef<LastTenSave>(emptySave());
  const counting = useRef(false);
  const clock = useRef(0);
  const loading = useRef(false);
  const playing = useRef(false);

  const catchUp = useCallback((): void => {
    if (host.stored) save.current = mergeSaves(save.current, readSave(host.stored()), playing.current);
  }, [host]);
  const keep = useCallback((): void => host.save(writeSave(save.current)), [host]);
  const count = useCallback((event: LastTenEvent, no: number, took?: number): void => {
    if (counting.current) host.count({ event, place: host.place, no, ...(took === undefined ? {} : { seconds: took }) });
  }, [host]);
  const countOnce = useCallback((event: LastTenEvent, no: number, took?: number): void => {
    catchUp();
    if (save.current.counted[event] === no) return;
    save.current.counted[event] = no;
    count(event, no, took);
    keep();
  }, [catchUp, count, keep]);

  // Puts the board where the save says it is.
  const restore = useCallback((today: LastTenDay): void => {
    const { now } = save.current;
    const fresh = newLastTen(today);
    // Saved plays are replayed, so a damaged save cannot put the board in an impossible state.
    const replayed = now?.no === today.no
      ? now.plays.reduce<LastTenGame | null>((g, p) => g && playLastTen(g, p.card, p.pile), fresh)
      : null;
    const known = replayed && now;
    setGame(known ? { ...replayed, wrong: now.wrong, nudges: now.nudges } : fresh);
    clock.current = known ? now.seconds : 0;
    const finished = resultOf(save.current, today.no);
    // Finished: the board as it ended, and the time it took.
    if (finished) setGame({ ...fresh, plays: solveLastTen(today) ?? [] });
    setSeconds(finished ? finished.seconds : Math.floor(clock.current));
    playing.current = false;
    setResult(finished);
    setStatus(finished ? 'done' : 'ready');
  }, []);

  // `quietly`: what is on screen stays when it fails.
  const load = useCallback(async (quietly = false): Promise<void> => {
    if (loading.current) return;
    loading.current = true;
    try {
      const { today, counting: on, nextAt: next, saved } = await host.load();
      save.current = readSave(saved);
      counting.current = on;
      setDay(today);
      setNextAt(next);
      restore(today);
      const { done, seen } = save.current;
      if (done[today.no - 1]) countOnce('nextDay', today.no);
      if (done[today.no - 7]) countOnce('nextWeek', today.no);
      const link = host.friend ? packLastTenResult(host.friend) : null;
      if (link && done[host.friend!.no] !== link && !seen.includes(link)) {
        catchUp();
        save.current.seen.push(link);
        count('visit', today.no);
        keep();
      }
    } catch {
      if (!quietly) setStatus('failed');
    } finally {
      loading.current = false;
    }
  }, [host, restore, catchUp, count, countOnce, keep]);
  useEffect(() => { void load(); }, [load]);

  // A page left open overnight shows the new day's puzzle when it is looked at again. A game being played is left alone.
  const over = Boolean(host.renews) && (status === 'ready' || status === 'done');
  useEffect(() => {
    if (!over) return undefined;
    const look = (): void => { if (document.visibilityState === 'visible' && Date.now() >= nextAt) void load(true); };
    document.addEventListener('visibilitychange', look);
    window.addEventListener('pageshow', look);
    return () => { document.removeEventListener('visibilitychange', look); window.removeEventListener('pageshow', look); };
  }, [over, nextAt, load]);

  // Another tab went on with this puzzle, or finished it.
  useEffect(() => host.watch?.(() => {
    if (!day) return;
    catchUp();
    if (!playing.current ? status === 'ready' : resultOf(save.current, day.no)) restore(day);
  }), [host, day, status, catchUp, restore]);

  const keepClock = useCallback((): void => {
    const { now } = save.current;
    if (!playing.current || !now) return;
    catchUp();
    if (save.current.now) save.current.now = { ...now, seconds: clock.current };
    keep();
  }, [catchUp, keep]);
  useEffect(() => {
    if (status !== 'playing') return undefined;
    let last = performance.now();
    const tick = (): void => {
      const now = performance.now();
      if (document.visibilityState === 'visible') clock.current += (now - last) / 1000;
      last = now;
      setSeconds(Math.floor(clock.current));
    };
    const timer = setInterval(tick, 250);
    // Leaving counts and saves the time up to that moment; coming back starts from there.
    const seen = (): void => {
      if (document.visibilityState === 'hidden') {
        clock.current += (performance.now() - last) / 1000;
        keepClock();
      }
      last = performance.now();
    };
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('pagehide', keepClock);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', seen); window.removeEventListener('pagehide', keepClock); };
  }, [status, keepClock]);

  const move = useCallback((next: LastTenGame): void => {
    if (!day) return;
    setGame(next);
    if (lastTenSolved(next)) {
      const took = Math.max(1, Math.floor(clock.current));
      const mine = lastTenResult(next, day.no, took);
      save.current.now = null;
      catchUp();
      const inTime = !host.renews || Date.now() < nextAt + GRACE_MS;
      if (inTime) save.current.done[day.no] ??= packLastTenResult(mine);
      playing.current = false;
      const stands = resultOf(save.current, day.no) ?? mine;
      setResult(stands);
      setSeconds(stands.seconds);
      setStatus('done');
      keep();
      countOnce('finish', day.no, took);
    } else {
      save.current.now = savedGame(day.no, next, clock.current);
      catchUp();
      keep();
    }
  }, [day, host, nextAt, catchUp, countOnce, keep]);

  const view: LastTenView = {
    status, day, game, result, seconds, nextAt,
    streak: day ? lastTenStreak(save.current, day.no) : 0,
    begun: (game?.plays.length ?? 0) > 0 || seconds > 0
  };
  return {
    view,
    reload: (): void => { void load(); },
    start: (): void => {
      if (!day || !game) return;
      if (host.renews && Date.now() >= nextAt) { void load(); return; }
      playing.current = true;
      save.current.now = savedGame(day.no, game, clock.current);
      catchUp();
      keep();
      countOnce('start', day.no);
      setStatus('playing');
    },
    play: (card: number, pile: LastTenPile): boolean => {
      const next = game && playLastTen(game, card, pile);
      if (next) move(next);
      return Boolean(next);
    },
    takeBack: (): void => { if (game) move(takeBackLastTen(game)); },
    restart: (): void => { if (game) move(restartLastTen(game)); },
    // How many plays the nudge took back.
    nudge: (): number => {
      if (!game) return 0;
      const next = nudgeLastTen(game);
      move(next);
      return game.plays.length - next.plays.length;
    },
    share: async (): Promise<'shared' | 'copied' | 'failed' | 'cancelled'> => {
      if (!day || !result) return 'failed';
      const how = await host.share(day, result);
      if (how === 'shared' || how === 'copied') countOnce('share', day.no);
      return how;
    }
  };
}
