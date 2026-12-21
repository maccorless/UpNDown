import { describe, expect, it } from 'vitest';
import { computeStats } from '../src/stats.js';
import { gameScore } from '../src/score.js';
import { row } from './helpers.js';

describe('gameScore', () => {
  it('gives a win 100, and a loss a curve that rewards the last cards most', () => {
    const lost = (cardsLeft: number) => gameScore({ outcome: 'lost', cardsTotal: 98, cardsLeft });
    expect(gameScore({ outcome: 'won', cardsTotal: 98, cardsLeft: 0 })).toBe(100);
    expect([lost(49), lost(10), lost(3), lost(1)]).toEqual([12, 71, 90, 96]);
    expect(lost(98)).toBe(0);
  });

  it('gives an abandoned game no score', () => {
    expect(gameScore({ outcome: 'abandoned', cardsTotal: 98, cardsLeft: 40 })).toBeNull();
  });
});

describe('scores in the profile', () => {
  it('shows the best, the average of the last 10, and the last 20 finished games, oldest first', () => {
    const rows = [
      row({ outcome: 'lost', cardsLeft: 10 }),
      row({ outcome: 'abandoned', cardsLeft: 50 }),
      row({ outcome: 'won', cardsLeft: 0 }),
      row({ outcome: 'lost', cardsLeft: 3 })
    ];
    const { scores } = computeStats(rows, { tz: 'UTC', now: 9_000_000_000 });
    expect(scores).toEqual({ best: 100, averageLast10: Math.round((71 + 100 + 90) / 3), last20: [71, 100, 90] });
  });

  it('has no score before a game is finished', () => {
    expect(computeStats([], { tz: 'UTC', now: 0 }).scores).toEqual({ best: null, averageLast10: null, last20: [] });
  });
});

describe('the guided first game', () => {
  it('counts for nothing but the Graduate badge', async () => {
    const { evaluateAchievements } = await import('../src/achievements.js');
    const guided = row({ gameId: 'guided-a3f1', mode: 'solitaire', playerCount: 1, outcome: 'won' });
    const stats = computeStats([guided], { tz: 'UTC', now: 9_000_000_000 });
    expect(stats.totals.games).toBe(0);
    const badges = evaluateAchievements([guided], { tz: 'UTC', now: 9_000_000_000, signedIn: false });
    expect(badges.find((b) => b.id === 'graduate')?.tier).toBe(1);
    expect(badges.filter((b) => b.tier > 0).map((b) => b.id)).toEqual(['graduate']);
  });
});

describe('the time-zone cache', () => {
  it('does not grow with new spellings of a zone name', async () => {
    const { cachedTimeZoneCount, isValidTimeZone } = await import('../src/time.js');
    expect(isValidTimeZone('America/Argentina/ComodRivadavia')).toBe(true);
    const before = cachedTimeZoneCount();
    const name = 'america/argentina/comodrivadavia';
    for (let i = 0; i < 200; i += 1) {
      const variant = [...name].map((ch, j) => ((i >> (j % 8)) & 1 ? ch.toUpperCase() : ch)).join('');
      expect(isValidTimeZone(variant)).toBe(true);
    }
    expect(cachedTimeZoneCount()).toBe(before);
  });
});
