import { describe, expect, it } from 'vitest';
import { DAILY_PLAYER_ID, dailyDeck, newDailyState, playCard, replayDaily, secureRandom, shuffle } from '../src/index.js';
import type { GameState } from '@upndown/shared-types';

const DATE = '2026-12-21';

function greedy(date: string, limit: number): GameState {
  let state = newDailyState(date);
  while (state.gamePhase === 'playing' && state.playLog!.length < limit) {
    let next: GameState | null = null;
    for (const card of state.players[0]!.hand) {
      for (const pile of state.foundationPiles) {
        try { next = playCard(state, DAILY_PLAYER_ID, card.id, pile.id); break; } catch { /* not legal */ }
      }
      if (next) break;
    }
    if (!next) break;
    state = next;
  }
  return state;
}

// The server works out a Daily Deal score by replaying the plays the browser sends, so a replay must land on exactly the
// game that was played, and an impossible play must be refused rather than skipped.
describe('replaying a Daily Deal game', () => {
  it('logs each play of a game started with a log, and nothing for other games', () => {
    const played = greedy(DATE, 5);
    expect(played.playLog).toHaveLength(5);
    expect(newDailyState(DATE).playLog).toEqual([]);
  });

  // The hand went from 7 to 8 on 25 December: the days on each side are dealt, and replayed, with their own.
  it.each([[DATE, 7], ['2026-12-24', 7], ['2026-12-25', 8]])('ends on the same game as was played (%s, a hand of %i)', (date, hand) => {
    expect(newDailyState(date).players[0]!.hand).toHaveLength(hand);
    const played = greedy(date, 1000);
    const replayed = replayDaily(date, played.playLog!)!;
    expect(replayed.foundationPiles).toEqual(played.foundationPiles);
    expect(replayed.drawPile).toEqual(played.drawPile);
    expect(replayed.players[0]!.hand).toEqual(played.players[0]!.hand);
    expect(replayed.gamePhase).toBe(played.gamePhase);
  });

  it('refuses a play that is not legal at that point', () => {
    const plays = greedy(DATE, 10).playLog!;
    expect(replayDaily(DATE, [...plays, plays[0]!])).toBeNull();
    expect(replayDaily(DATE, [['c-999', 0]])).toBeNull();
  });

  it('deals each day the same, and different days differently', () => {
    expect(dailyDeck(DATE)).toEqual(dailyDeck(DATE));
    expect(dailyDeck(DATE)).not.toEqual(dailyDeck('2026-12-22'));
  });
});

describe('the random source for deals and trades', () => {
  it('gives numbers in [0, 1)', () => {
    for (let i = 0; i < 1000; i += 1) {
      const n = secureRandom();
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }
  });

  it('shuffles to a permutation of the input', () => {
    const input = Array.from({ length: 98 }, (_, i) => i);
    expect([...shuffle(input)].sort((a, b) => a - b)).toEqual(input);
  });
});
