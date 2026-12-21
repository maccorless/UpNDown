import { describe, expect, it } from 'vitest';
import { dailyBinOf, dailyDateOfRun, dailyDayNumber, dailyDealSettings, dailyLabel, dailyRunId, dailyShareBeaten, undoLimitOf, cheatLimitOf, CHEAT_KINDS } from '../src/index.js';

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
    expect(dailyDealSettings).toMatchObject({ maxCardValue: 99, handSize: 7, minCardsPerTurn: 2 });
    expect(undoLimitOf(dailyDealSettings, true)).toBe('off');
    for (const kind of CHEAT_KINDS) expect(cheatLimitOf(dailyDealSettings, kind)).toBe('off');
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
