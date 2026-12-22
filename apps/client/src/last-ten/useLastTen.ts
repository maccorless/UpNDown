import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { packLastTenResult, type LastTenDay, type LastTenEvent, type LastTenResult } from '@upndown/shared-types';
import { lastTenResult, lastTenSolved, newLastTen, nudgeLastTen, playLastTen, restartLastTen, takeBackLastTen, type LastTenGame, type LastTenPile } from '@upndown/engine';
import type { LastTenHost } from './host.js';
import { emptySave, lastTenStreak, readSave, resultOf, savedGame, writeSave, type LastTenSave } from './save.js';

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

// The day's game, its clock (which runs only while the page is in view), and what is saved.
export function useLastTen(host: LastTenHost) {
  const [status, setStatus] = useState<LastTenView['status']>('loading');
  const [day, setDay] = useState<LastTenDay | null>(null);
  const [game, setGame] = useState<LastTenGame | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [nextAt, setNextAt] = useState(0);
  const save = useRef<LastTenSave>(emptySave());
  const counting = useRef(false);
  const clock = useRef(0);

  const keep = useCallback((): void => host.save(writeSave(save.current)), [host]);
  const count = useCallback((event: LastTenEvent, no: number, took?: number): void => {
    if (counting.current) host.count({ event, place: host.place, no, ...(took === undefined ? {} : { seconds: took }) });
  }, [host]);
  const countOnce = useCallback((event: LastTenEvent, no: number): void => {
    if (save.current.counted[event] === no) return;
    save.current.counted[event] = no;
    count(event, no);
    keep();
  }, [count, keep]);

  const load = useCallback(async (): Promise<void> => {
    try {
      const { today, counting: on, nextAt: next, saved } = await host.load();
      save.current = readSave(saved);
      counting.current = on;
      const { now, done } = save.current;
      setDay(today);
      setNextAt(next);
      const fresh = newLastTen(today);
      // Saved plays are replayed, so a damaged save cannot put the board in an impossible state.
      const replayed = now?.no === today.no
        ? now.plays.reduce<LastTenGame | null>((g, p) => g && playLastTen(g, p.card, p.pile), fresh)
        : null;
      setGame(replayed && now ? { ...replayed, wrong: now.wrong, nudges: now.nudges } : fresh);
      clock.current = replayed && now ? now.seconds : 0;
      setSeconds(Math.floor(clock.current));
      setStatus(resultOf(save.current, today.no) ? 'done' : 'ready');
      if (done[today.no - 1]) countOnce('nextDay', today.no);
      if (done[today.no - 7]) countOnce('nextWeek', today.no);
      if (host.friend && done[host.friend.no] !== packLastTenResult(host.friend)) countOnce('visit', today.no);
    } catch {
      setStatus('failed');
    }
  }, [host, countOnce]);
  useEffect(() => { void load(); }, [load]);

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
    // Leaving counts the time up to that moment; coming back starts from there.
    const seen = (): void => {
      if (document.visibilityState === 'hidden') clock.current += (performance.now() - last) / 1000;
      last = performance.now();
    };
    document.addEventListener('visibilitychange', seen);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', seen); };
  }, [status]);

  const move = useCallback((next: LastTenGame): void => {
    if (!day) return;
    setGame(next);
    if (lastTenSolved(next)) {
      const took = Math.max(1, Math.floor(clock.current));
      const result = lastTenResult(next, day.no, took);
      save.current = { ...save.current, now: null, done: { ...save.current.done, [day.no]: packLastTenResult(result) } };
      setSeconds(took);
      setStatus('done');
      count('finish', day.no, took);
    } else {
      save.current = { ...save.current, now: savedGame(day.no, next, clock.current) };
    }
    keep();
  }, [day, count, keep]);

  const result = useMemo(() => (day && status === 'done' ? resultOf(save.current, day.no) : null), [day, status]);
  const view: LastTenView = {
    status, day, game, result, seconds, nextAt,
    streak: day ? lastTenStreak(save.current, day.no) : 0,
    begun: (game?.plays.length ?? 0) > 0 || seconds > 0
  };
  return {
    view,
    reload: load,
    start: (): void => { if (day) countOnce('start', day.no); setStatus('playing'); },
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
      if (how === 'shared' || how === 'copied') count('share', day.no);
      return how;
    }
  };
}
