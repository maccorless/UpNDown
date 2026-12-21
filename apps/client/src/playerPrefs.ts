import { useEffect, useRef, useState } from 'react';
import type { GameState, ReactionType } from '@upndown/shared-types';

// Settings that belong to one person, not to the game: remembered on this device (and, when signed in, with the account) and applied at once.
// (Sound effects is the third; it predates this file and lives in App.)
const ARROWS_KEY = 'upndown.arrows.v1';
const AUTO_MARKS_KEY = 'upndown.autoMarks.v1';
const PATTERNS_KEY = 'upndown.pilePatterns.v1';
// The single auto-mark switch from before the three level choices. Read once, so a player who had it on keeps all three levels.
const LEGACY_AUTO_MARK_KEY = 'upndown.autoMark.v1';

export const ALL_AUTO_MARK_LEVELS: readonly ReactionType[] = ['like', 'love', 'really_love'];
export const AUTO_MARK_NAMES: Record<ReactionType, string> = { like: 'Like', love: 'Love', really_love: 'Really love' };
const LEVEL_ORDER = ALL_AUTO_MARK_LEVELS;

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : raw === 'true';
  } catch {
    return fallback;
  }
}

function writeFlag(key: string, value: boolean): void {
  try { window.localStorage.setItem(key, String(value)); } catch { /* storage may be blocked; the setting then lasts for this visit */ }
}

// Keeps only real levels, each once, in the fixed order: the same choice is always the same list.
export function normalizeAutoMarks(levels: readonly string[]): ReactionType[] {
  return LEVEL_ORDER.filter((level) => levels.includes(level));
}

function readAutoMarks(): ReactionType[] {
  try {
    const raw = window.localStorage.getItem(AUTO_MARKS_KEY);
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return normalizeAutoMarks(parsed.filter((v): v is string => typeof v === 'string'));
    }
    if (window.localStorage.getItem(LEGACY_AUTO_MARK_KEY) === 'true') return [...ALL_AUTO_MARK_LEVELS];
  } catch {
    /* blocked or damaged storage: nothing chosen */
  }
  return [];
}

function writeAutoMarks(levels: readonly ReactionType[]): void {
  try { window.localStorage.setItem(AUTO_MARKS_KEY, JSON.stringify(normalizeAutoMarks(levels))); } catch { /* as writeFlag */ }
}

export interface PlayerPrefs {
  showArrows: boolean;
  autoMarks: ReactionType[];
  // Patterns on the piles (stripes on the down piles), so the two kinds differ by more than colour. On unless turned off.
  pilePatterns: boolean;
  changeShowArrows: (value: boolean) => void;
  changeAutoMarks: (levels: ReactionType[]) => void;
  changePilePatterns: (value: boolean) => void;
}

export function usePlayerPrefs(): PlayerPrefs {
  const [showArrows, setShowArrows] = useState(() => readFlag(ARROWS_KEY, true));
  const [autoMarks, setAutoMarks] = useState<ReactionType[]>(() => readAutoMarks());
  const [pilePatterns, setPilePatterns] = useState(() => readFlag(PATTERNS_KEY, true));
  // A class on the page root, so every board (and the How to Play screenshots' styles) can follow it without being told.
  useEffect(() => {
    document.documentElement.classList.toggle('pile-patterns', pilePatterns);
  }, [pilePatterns]);
  return {
    showArrows,
    autoMarks,
    pilePatterns,
    changeShowArrows: (value) => { setShowArrows(value); writeFlag(ARROWS_KEY, value); },
    changePilePatterns: (value) => { setPilePatterns(value); writeFlag(PATTERNS_KEY, value); },
    changeAutoMarks: (levels) => { const next = normalizeAutoMarks(levels); setAutoMarks(next); writeAutoMarks(next); }
  };
}

interface AutoMarkSyncArgs {
  autoMarks: readonly ReactionType[];
  state: GameState | null;
  playerId: string | null;
  connected: boolean;
  // Tells the server; resolves true when it accepted.
  send: (gameId: string, levels: ReactionType[]) => Promise<boolean>;
}

// The server marks the piles, so it has to be told what this person wants. Whenever a game is being played at a table and the
// seat disagrees with the preference (the person changed a box, or sat down with some already chosen), say so once. A failed send is
// tried again the next time the game moves.
export function useAutoMarkSync({ autoMarks, state, playerId, connected, send }: AutoMarkSyncArgs): void {
  const sent = useRef('');
  const sendRef = useRef(send);
  sendRef.current = send;
  const gameId = state?.gameId;
  const playing = state?.gamePhase === 'playing' && !state.isSolitaire;
  const seat = state?.players.find((p) => p.id === playerId);
  const wanted = normalizeAutoMarks(autoMarks);
  const seatLevels = seat ? normalizeAutoMarks(seat.autoMarks ?? []) : null;
  const seatKey = seatLevels?.join(',') ?? null;
  const wantedKey = wanted.join(',');
  // Each update of the game is a reason to look again, so a send that failed is retried.
  const moveCount = state?.statistics.turns;
  useEffect(() => {
    if (!gameId || !playing || !connected || seatKey === null || seatKey === wantedKey) return;
    const key = `${gameId}:${playerId}:${wantedKey}:${moveCount}`;
    if (sent.current === key) return;
    sent.current = key;
    void sendRef.current(gameId, wanted);
    // `wanted` is derived from wantedKey, so the key alone says when it changed.
  }, [gameId, playing, connected, seatKey, wantedKey, playerId, moveCount]);
}
