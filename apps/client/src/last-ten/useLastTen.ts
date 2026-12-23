import { useCallback, useEffect, useRef, useState } from 'react';
import { packLastTenResult, type LastTenBoard, type LastTenDay, type LastTenEvent, type LastTenResult } from '@upndown/shared-types';
import { lastTenResult, lastTenSolved, newLastTen, nudgeLastTen, playLastTen, restartLastTen, solveLastTen, takeBackLastTen, type LastTenGame, type LastTenPile } from '@upndown/engine';
import type { LastTenHost } from './host.js';
import { emptySave, joinPast, lastTenStreak, mergeSaves, pastOf, readSave, resultOf, savedGame, writeSave, type LastTenSave } from './save.js';

export interface LastTenView {
  status: 'loading' | 'failed' | 'ready' | 'playing' | 'done';
  day: LastTenDay | null;
  game: LastTenGame | null;
  result: LastTenResult | null;
  seconds: number;
  streak: number;
  nextAt: number;
  begun: boolean;
  /** The puzzle of the day, whichever is open. */
  today: number;
  save: LastTenSave;
  board: LastTenBoard | null;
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
  const playing = useRef<'now' | 'old' | null>(null);
  const newest = useRef<LastTenDay | null>(null);
  const [board, setBoard] = useState<LastTenBoard | null>(null);
  const asked = useRef(0);
  // The puzzle on the board now, for what comes back after a wait; who is signed in; and whose game is being played.
  const here = useRef<LastTenDay | null>(null);
  const who = useRef<string | null>(null);
  const startedAs = useRef('');
  const told = useRef<Promise<void>>(Promise.resolve());
  const slot = (no: number): 'now' | 'old' => (no === newest.current?.no ? 'now' : 'old');

  const catchUp = useCallback((): void => {
    // Nothing stored: a first visit, or storage is blocked. What this page knows is all there is.
    const text = host.stored?.();
    if (text) save.current = mergeSaves(save.current, readSave(text), playing.current);
  }, [host]);
  const keep = useCallback((): void => host.save(writeSave(save.current)), [host]);

  // The latest question asked is the one whose answer is shown.
  const showBoard = useCallback(async (no: number, answer?: Promise<LastTenBoard | null>): Promise<void> => {
    if (!host.plays) return;
    const mine = asked.current += 1;
    const got = await (answer ?? host.plays.board(no, save.current.player)).catch(() => null);
    if (mine === asked.current) setBoard(got);
  }, [host]);
  // Tells the server of finished plays, this one or any it did not answer for before.
  const send = useCallback(async (no: number): Promise<LastTenBoard | null> => {
    let shown: LastTenBoard | null = null;
    await told.current;
    for (const play of save.current.unsent) {
      const got = await host.plays!.finish(play).catch(() => null);
      if (got === null) continue;
      if (got !== 'refused' && play.no === no) shown = got;
      catchUp();
      save.current.unsent = save.current.unsent.filter((p) => p.no !== play.no || p.player !== play.player);
      keep();
    }
    return shown ?? host.plays!.board(no, save.current.player);
  }, [host, catchUp, keep]);
  // Only the day's own puzzle is counted.
  const count = useCallback((event: LastTenEvent, no: number, took?: number): void => {
    if (counting.current && no === newest.current?.no) host.count({ event, place: host.place, no, ...(took === undefined ? {} : { seconds: took }) });
  }, [host]);
  const countOnce = useCallback((event: LastTenEvent, no: number, took?: number): void => {
    catchUp();
    if (save.current.counted[event] === no || no !== newest.current?.no) return;
    save.current.counted[event] = no;
    count(event, no, took);
    keep();
  }, [catchUp, count, keep]);

  // Puts the board where the save says it is.
  const restore = useCallback((today: LastTenDay): void => {
    here.current = today;
    const now = [save.current.now, save.current.old].find((g) => g?.no === today.no);
    const fresh = newLastTen(today);
    // Saved plays are replayed, so a damaged save cannot put the board in an impossible state.
    const replayed = now
      ? now.plays.reduce<LastTenGame | null>((g, p) => g && playLastTen(g, p.card, p.pile), fresh)
      : null;
    const known = replayed && now;
    setGame(known ? { ...replayed, wrong: now.wrong, nudges: now.nudges, backs: now.backs } : fresh);
    clock.current = known ? now.seconds : 0;
    const finished = resultOf(save.current, today.no);
    // Finished: the board as it ended, and the time it took.
    if (finished) setGame({ ...fresh, plays: solveLastTen(today) ?? [] });
    setSeconds(finished ? finished.seconds : Math.floor(clock.current));
    playing.current = null;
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
      newest.current = today;
      // A save from before players had a number gets its number for good.
      if (host.plays) keep();
      // Yesterday's, left part-way, is now a game of an earlier day.
      if (save.current.now && save.current.now.no !== today.no) {
        if (save.current.now.plays.length > 0) save.current.old = save.current.now;
        save.current.now = null;
        keep();
      }
      setDay(today);
      setNextAt(next);
      restore(today);
      void showBoard(today.no, host.plays && save.current.unsent.length > 0 ? send(today.no) : undefined);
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
  }, [host, restore, catchUp, count, countOnce, keep, showBoard, send]);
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
    const which = playing.current;
    const now = which && save.current[which];
    if (!which || !now) return;
    catchUp();
    if (save.current[which]) save.current[which] = { ...now, seconds: clock.current };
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
      const which = slot(day.no);
      save.current[which] = null;
      catchUp();
      const inTime = !host.renews || (which === 'now' && Date.now() < nextAt + GRACE_MS);
      if (!resultOf(save.current, day.no)) {
        save.current[inTime ? 'done' : 'late'][day.no] = packLastTenResult(mine);
        if (next.backs > 0) save.current.backs[day.no] = next.backs;
        if (host.plays) {
          save.current.unsent.push({
            player: startedAs.current, no: day.no, seconds: took, plays: next.plays.map((p) => `${p.card}${p.pile === 'up' ? 'u' : 'd'}`),
            wrong: [...next.wrong], backs: next.backs, checks: next.nudges
          });
        }
      }
      playing.current = null;
      const stands = resultOf(save.current, day.no) ?? mine;
      setResult(stands);
      setSeconds(stands.seconds);
      setStatus('done');
      keep();
      countOnce('finish', day.no, took);
      if (host.plays) void showBoard(day.no, send(day.no));
    } else {
      save.current[slot(day.no)] = savedGame(day.no, next, clock.current);
      catchUp();
      keep();
    }
  }, [day, host, nextAt, catchUp, countOnce, keep, showBoard, send]);

  // Who is here. An account's results come from every device; another person's, or an account's after signing out, are left
  // behind. It may only become known during a game, which goes on for whoever it is.
  const user = useCallback(async (id: string | null): Promise<void> => {
    who.current = id;
    const settle = (): void => { if (!playing.current && here.current) restore(here.current); };
    catchUp();
    if (save.current.account !== null && save.current.account !== id) {
      const which = playing.current;
      save.current = { ...emptySave(), unsent: save.current.unsent, ...(which ? { [which]: save.current[which] } : {}) };
      keep();
      settle();
    }
    if (id === null || !host.plays) return;
    const past = await host.plays.join(save.current.player, pastOf(save.current)).catch(() => null);
    if (!past || who.current !== id) return;
    catchUp();
    if (save.current.account !== null && save.current.account !== id) return;
    save.current = { ...joinPast(save.current, past), account: id };
    keep();
    settle();
    if (!playing.current && here.current) void showBoard(here.current.no);
  }, [host, catchUp, keep, restore, showBoard]);

  // A finish the server has not answered for is sent again while the page is open.
  useEffect(() => {
    if (!host.plays || status !== 'done' || !day) return undefined;
    const again = (): void => { if (save.current.unsent.length > 0) void showBoard(day.no, send(day.no)); };
    const timer = setInterval(again, 15_000);
    window.addEventListener('online', again);
    return () => { clearInterval(timer); window.removeEventListener('online', again); };
  }, [host, status, day, showBoard, send]);

  // Opens the puzzle of another day, or the day's own again.
  const open = useCallback(async (no: number): Promise<boolean> => {
    const next = no === newest.current?.no ? newest.current : await host.past?.(no).catch(() => null);
    if (!next) return false;
    keepClock();
    playing.current = null;
    catchUp();
    setBoard(null);
    setDay(next);
    restore(next);
    void showBoard(no);
    return true;
  }, [host, keepClock, catchUp, restore, showBoard]);

  const view: LastTenView = {
    status, day, game, result, seconds, nextAt,
    streak: newest.current ? lastTenStreak(save.current, newest.current.no) : 0,
    today: newest.current?.no ?? 0,
    save: save.current,
    board: board?.no === day?.no ? board : null,
    begun: (game?.plays.length ?? 0) > 0 || seconds > 0
  };
  return {
    view,
    reload: (): void => { void load(); },
    user,
    open,
    named: (): void => { if (day) void showBoard(day.no); },
    start: (): void => {
      if (!day || !game) return;
      const which = slot(day.no);
      if (host.renews && which === 'now' && Date.now() >= nextAt) { void load(); return; }
      playing.current = which;
      save.current[which] = savedGame(day.no, game, clock.current);
      catchUp();
      keep();
      if (host.plays && host.place !== 'reddit') {
        startedAs.current = save.current.player;
        const begin = { player: save.current.player, no: day.no, place: host.place, begun: view.begun };
        const { plays } = host;
        // Without a start on record the finish cannot be taken, so a lost one is sent again.
        told.current = (async () => {
          for (const wait of [1000, 4000, 0]) {
            try { return await plays.start(begin); } catch { await new Promise((resolve) => { setTimeout(resolve, wait); }); }
          }
        })();
      }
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
