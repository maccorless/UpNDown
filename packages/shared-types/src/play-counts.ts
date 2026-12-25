import { z } from 'zod';
import type { GameSettings } from './game-types.js';

// The difficulty levels, and the anonymous totals of games played (never who: see apps/server/src/play-stats).
export const LEVEL_NAMES = ['trivial', 'easy', 'normal', 'hard'] as const;
export type LevelName = typeof LEVEL_NAMES[number];
export interface LevelPreset { label: string; maxCardValue: number; handSize: number; minCardsPerTurn: number; autoRefillHand: boolean }
export type LevelPresets = Record<LevelName, LevelPreset>;
export const PRESET_MIN_CARD = 2;

const TABLE_PRESETS: LevelPresets = {
  trivial: { label: 'Trivial', maxCardValue: 29, handSize: 9, minCardsPerTurn: 1, autoRefillHand: true },
  easy:    { label: 'Easy',    maxCardValue: 59, handSize: 8, minCardsPerTurn: 1, autoRefillHand: true },
  normal:  { label: 'Normal',  maxCardValue: 99, handSize: 7, minCardsPerTurn: 2, autoRefillHand: false },
  hard:    { label: 'Hard',    maxCardValue: 99, handSize: 6, minCardsPerTurn: 3, autoRefillHand: false }
};

// Solitaire has a hand of one more at Normal and Hard, and no turns, so two a turn (the value saved with every solitaire game) changes nothing.
const SOLITAIRE_PRESETS: LevelPresets = {
  ...TABLE_PRESETS,
  normal: { ...TABLE_PRESETS.normal, handSize: 8 },
  hard: { ...TABLE_PRESETS.hard, handSize: 7, minCardsPerTurn: 2 }
};

export const presetsFor = (isSolitaire: boolean): LevelPresets => (isSolitaire ? SOLITAIRE_PRESETS : TABLE_PRESETS);

// The level these settings are, or null for a player's own. Solitaire has no turns (the hand refills after every card), so there a level is
// matched on the deck and the hand only. A saved game that does not say whether hands refilled is matched without it.
export function levelOf(settings: Pick<GameSettings, 'minCardValue' | 'maxCardValue' | 'handSize' | 'minCardsPerTurn'> & { autoRefillHand?: boolean | undefined }, isSolitaire: boolean): LevelName | null {
  if (settings.minCardValue !== PRESET_MIN_CARD) return null;
  const presets = presetsFor(isSolitaire);
  return LEVEL_NAMES.find((name) => {
    const p = presets[name];
    return settings.maxCardValue === p.maxCardValue && settings.handSize === p.handSize
      && (isSolitaire || (settings.minCardsPerTurn === p.minCardsPerTurn && (settings.autoRefillHand ?? p.autoRefillHand) === p.autoRefillHand));
  }) ?? null;
}

export const COUNTED_LEVELS = [...LEVEL_NAMES, 'custom'] as const;
export type CountedLevel = typeof COUNTED_LEVELS[number];
export const COUNTED_EVENTS = ['start', 'won', 'lost'] as const;
export type CountedEvent = typeof COUNTED_EVENTS[number];
// Games played in the browser. The server sees games at tables itself.
export const COUNTED_SOLO_KINDS = ['solitaire', 'daily', 'guided'] as const;
export type CountedSoloKind = typeof COUNTED_SOLO_KINDS[number];
export type CountedKind = CountedSoloKind | 'table';

/** All that a browser says about a solitaire game: nothing in it is about a person. */
export const playCountSchema = z.object({
  kind: z.enum(COUNTED_SOLO_KINDS),
  event: z.enum(COUNTED_EVENTS),
  level: z.enum(COUNTED_LEVELS)
}).strict();
export type PlayCount = z.infer<typeof playCountSchema>;
