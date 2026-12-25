import { describe, expect, it } from 'vitest';
import { defaultMultiplayerSettings, levelOf, normalSolitaireSettings, playCountSchema, presetsFor } from '../src/index.js';

describe('levels', () => {
  it('names the default games Normal, and a hand of 7 alone Hard', () => {
    expect(levelOf(defaultMultiplayerSettings, false)).toBe('normal');
    expect(levelOf(normalSolitaireSettings, true)).toBe('normal');
    expect(levelOf({ ...normalSolitaireSettings, handSize: 7 }, true)).toBe('hard');
    expect(levelOf({ ...normalSolitaireSettings, handSize: 5 }, true)).toBeNull();
  });
  it('asks at a table whether hands refill, unless a saved game does not say', () => {
    const easy = { ...presetsFor(false).easy, minCardValue: 2 };
    expect(levelOf(easy, false)).toBe('easy');
    expect(levelOf({ ...easy, autoRefillHand: false }, false)).toBeNull();
    expect(levelOf({ ...easy, autoRefillHand: undefined }, false)).toBe('easy');
    expect(levelOf({ ...easy, minCardValue: 10 }, false)).toBeNull();
  });
});

describe('what a browser may say about a game', () => {
  const good = { kind: 'solitaire', event: 'start', level: 'normal' };
  it('is the kind, the event and the level, and nothing else', () => {
    expect(playCountSchema.safeParse(good).success).toBe(true);
    for (const bad of [{ ...good, name: 'Ada' }, { ...good, kind: 'table' }, { ...good, event: 'login' }, { ...good, level: 'x' }, {}, null]) expect(playCountSchema.safeParse(bad).success).toBe(false);
  });
});
