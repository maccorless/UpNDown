import { act, render, renderHook, screen } from '@testing-library/react';
import { dailyRunId, type GameState } from '@upndown/shared-types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newDailyGame } from '../solitaire-games.js';
import { DAILY_KEY, dailyShareText, dailyStreak, readDaily } from './daily-store.js';
import { useDailyDeal } from './useDailyDeal.js';

const NOW = Date.parse('2026-12-21T15:00:00Z');
const now = () => NOW;

describe('the Daily Deal in the browser', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ date: '2026-12-21', spread: [0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 2] }), { status: 200 })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('counts days in a row, alive until today is over', () => {
    const record = { '2026-12-19': { score: 50 }, '2026-12-20': { score: 60 } };
    expect(dailyStreak(record, '2026-12-21')).toBe(2);
    expect(dailyStreak({ ...record, '2026-12-21': { score: 1 } }, '2026-12-21')).toBe(3);
    expect(dailyStreak(record, '2026-12-23')).toBe(0);
    expect(dailyShareText('21 Dec', 87)).toBe('UpNDown Daily 21 Dec: 87/100');
  });

  it('deals everyone the same game, and keeps the score of a finished day once', async () => {
    const game = newDailyGame('2026-12-21');
    expect(newDailyGame('2026-12-21').players[0]!.hand).toEqual(game.players[0]!.hand);
    const lost: GameState = { ...game, gamePhase: 'lost' };
    const { result, rerender } = renderHook((props: { state: GameState | null }) => useDailyDeal({ signedIn: false, state: props.state, runId: dailyRunId('2026-12-21'), nowMs: now }), { initialProps: { state: game } });
    expect(result.current.score).toBeNull();
    rerender({ state: lost });
    // 98 cards, 7 still in hand and the rest of the draw pile: a loss scored on the curve.
    expect(result.current.score).toBeGreaterThanOrEqual(0);
    expect(result.current.score).toBeLessThan(100);
    const kept = result.current.score;
    rerender({ state: { ...lost, gamePhase: 'won' } });
    expect(result.current.score).toBe(kept);
    expect(readDaily()['2026-12-21']?.score).toBe(kept);
    await act(async () => { await Promise.resolve(); });
  });

  it('counts leaving part-way as finishing the day', () => {
    const game = newDailyGame('2026-12-21');
    const { result } = renderHook(() => useDailyDeal({ signedIn: false, state: game, runId: dailyRunId('2026-12-21'), nowMs: now }));
    act(() => result.current.finishLeft());
    expect(result.current.score).toBe(0);
    expect(localStorage.getItem(DAILY_KEY)).toContain('2026-12-21');
  });

  it('does nothing for an ordinary solitaire game', () => {
    const game = { ...newDailyGame('2026-12-21'), gamePhase: 'won' as const };
    const { result } = renderHook(() => useDailyDeal({ signedIn: false, state: game, runId: 'a3f1c9d2', nowMs: now }));
    act(() => result.current.finishLeft());
    expect(result.current.score).toBeNull();
  });

  it('shows the played day on the landing card, with the share beaten and a copy button', async () => {
    const { Landing } = await import('../Landing.js');
    const auth = { status: 'guest', storage: 'ok', userId: null, playerName: null, nameConfirmed: false, settings: null } as never;
    render(<Landing auth={auth} firstVisit={false} onSolitaire={() => {}} solitaireSaves={[]} onResumeSolitaire={() => {}} onDiscardSolitaire={() => {}} onMultiplayer={() => {}} rejoinSeats={[]} onRejoin={() => {}}
      daily={{ date: '2026-12-21', label: '21 Dec', score: 95, streak: 3, beaten: 0.25 }} onDaily={() => {}} />);
    expect(screen.getByTestId('daily-done').textContent).toContain('95/100');
    expect(screen.getByTestId('daily-done').textContent).toContain('You beat 25%');
    expect(screen.getByTestId('daily-done').textContent).toContain('3 days in a row');
    expect(screen.getByTestId('daily-copy')).toBeTruthy();
  });
});
