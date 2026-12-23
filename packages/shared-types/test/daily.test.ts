import { describe, expect, it } from 'vitest';
import { dailyBinOf, dailyDateOf, dailyDateOfRun, dailyDayNumber, dailyDealSettings, dailyLabel, dailyRunId, dailyShareBeaten, normalSolitaireSettings, undoLimitOf, cheatLimitOf, CHEAT_KINDS } from '../src/index.js';

describe('the Daily Deal', () => {
  it('numbers days from 1 Jan 2026 and refuses strings that are not dates', () => {
    expect(dailyDayNumber('2026-01-01')).toBe(0);
    expect(dailyDayNumber('2026-12-21')).toBe(354);
    expect(dailyDayNumber('2026-02-30')).toBeNull();
    expect(dailyDayNumber('yesterday')).toBeNull();
    expect(dailyLabel('2026-12-21')).toBe('21 Dec');
  });

  it('knows a daily game by its run id', () => {
    expect(dailyDateOfRun(dailyRunId('2026-12-21'))).toBe('2026-12-21');
    expect(dailyDateOfRun('a3f1c9d2-5b7e')).toBeNull();
  });

  it('is played at Normal settings with undo and every cheat off', () => {
    const today = dailyDealSettings('2026-12-25');
    expect(today).toMatchObject({ minCardValue: 2, maxCardValue: 99, handSize: normalSolitaireSettings.handSize, minCardsPerTurn: 2 });
    expect(undoLimitOf(today, true)).toBe('off');
    for (const kind of CHEAT_KINDS) expect(cheatLimitOf(today, kind)).toBe('off');
  });

  it('has a hand of 7 up to 24 December 2026 and 8 from the 25th, by the UTC date', () => {
    const hand = (date: string): number => dailyDealSettings(date).handSize;
    expect(['2026-01-01', '2026-12-09', '2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01'].map(hand)).toEqual([7, 7, 7, 8, 8, 8]);
    expect(hand(dailyDateOf(Date.parse('2026-12-24T23:59:59.999Z')))).toBe(7);
    expect(hand(dailyDateOf(Date.parse('2026-12-25T00:00:00Z')))).toBe(8);
  });

  it('says what share of the day a score beat', () => {
    expect(dailyBinOf(100)).toBe(10);
    expect(dailyBinOf(99)).toBe(9);
    const spread = [2, 0, 0, 0, 0, 0, 0, 4, 0, 0, 4];
    expect(dailyShareBeaten(spread, 75)).toBe((2 + 2) / 10);
    expect(dailyShareBeaten(spread, 100)).toBe(6 / 10);
    expect(dailyShareBeaten(new Array(11).fill(0), 50)).toBeNull();
  });
});
