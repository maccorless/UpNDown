import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packLastTenResult, unpackLastTen, unpackLastTenResult, type LastTenCount } from '@upndown/shared-types';
import { solveLastTen } from '@upndown/engine';
import { LastTen } from './LastTen.js';
import type { LastTenHost } from './host.js';
import { ordinal } from './LastTenDays.js';
import { PRACTICE } from './usePractice.js';
import { LastTenLink } from './LastTenLink.js';
import { LAST_TEN_KEY, emptySave, joinPast, lastTenStreak, mergeSaves, readSave, reminderCalendar, writeSave } from './save.js';
import { linkedResult, shareText, takeFriend } from './web-host.js';

const today = { no: 12, date: '2027-01-01', grade: 4, ...unpackLastTen('67.44.23.41.72.90.92.33.37.31.28.82')! };
const ANSWER = [[23, 'Down'], [92, 'Up'], [33, 'Down'], [31, 'Down'], [41, 'Down'], [37, 'Down'], [28, 'Down'], [82, 'Up'], [72, 'Up'], [90, 'Up']] as const;

function hostWith(saved: string | null = null, extra: Partial<LastTenHost> = {}) {
  const kept = { text: saved };
  const counts: LastTenCount[] = [];
  const share = vi.fn(async () => 'copied' as const);
  const host: LastTenHost = {
    place: 'site', shareLabel: 'Share your result', share,
    load: async () => ({ today, counting: true, nextAt: Date.now() + 3_600_000, saved: kept.text }),
    save: (text) => { kept.text = text; },
    count: (c) => { counts.push(c); },
    ...extra
  };
  return { host, kept, counts, share };
}
const card = (n: number) => screen.getByRole('button', { name: new RegExp(`^${n}(,|$)`) });
const pile = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name} pile`) });
const play = (n: number, to: string): void => { fireEvent.click(card(n)); fireEvent.click(pile(to)); };
const begin = async (): Promise<void> => { fireEvent.click(await screen.findByTestId('lt-start')); };

beforeEach(() => { vi.stubGlobal('scrollTo', () => undefined); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('UpNDown Daily on screen', () => {
  it('is solved by the answer, counted, saved and shared', async () => {
    const { host, kept, counts, share } = hostWith();
    render(<LastTen host={host} />);
    await begin();
    ANSWER.forEach(([n, to]) => play(n, to));
    expect(screen.getByTestId('lt-done').textContent).toContain('Not one wrong turn');
    expect(readSave(kept.text).done[12]).toMatch(/^12-\d+-0000000000-0$/);
    expect(readSave(kept.text).now).toBeNull();
    await act(async () => { fireEvent.click(screen.getByTestId('lt-share')); });
    expect(share).toHaveBeenCalledOnce();
    expect(counts.map((c) => c.event)).toEqual(['start', 'finish', 'share']);
  });
  it('explains a refusal, and says when a play costs a card its last way out', async () => {
    render(<LastTen host={hostWith().host} />);
    await begin();
    play(92, 'Down');
    expect(screen.getByRole('status').textContent).toBe('92 can\'t go on Down. It takes anything lower than 44, or exactly 54.');
    fireEvent.click(pile('Up'));
    ([[33, 'Down'], [31, 'Down'], [28, 'Down'], [23, 'Down']] as const).forEach(([n, to]) => play(n, to));
    expect(screen.getByRole('status').textContent).toBe('41 and 37 can\'t be played any more. Take back to save them.');
    // A refusal is still explained while a card is struck out.
    play(41, 'Down');
    expect(screen.getByRole('status').textContent).toMatch(/^41 can't go on Down\./);
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByRole('status').textContent).toMatch(/your result will say you checked/);
    expect(pile('Down').textContent).toContain('28');
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    expect(screen.getByRole('status').textContent).toMatch(/^Undid \d plays?\. The rest (is|are) right\.$/);
  });
  it('picks up a game left part-way, with its clock and its marks', async () => {
    const { host, kept } = hostWith();
    const first = render(<LastTen host={host} />);
    await begin();
    play(23, 'Down');
    first.unmount();
    const save = readSave(kept.text);
    kept.text = writeSave({ ...save, now: { ...save.now!, seconds: 65, wrong: [2, ...save.now!.wrong.slice(1)] } });
    render(<LastTen host={host} />);
    expect((await screen.findByTestId('lt-start')).textContent).toBe('Carry on');
    expect(screen.getByRole('timer').textContent).toBe('1:05');
    await begin();
    expect(pile('Down').textContent).toContain('23');
    ANSWER.slice(1).forEach(([n, to]) => play(n, to));
    expect(screen.getByTestId('lt-done').textContent).toContain('2 wrong turns');
  });
  it('counts a return the next day once, and a visit from someone else\'s link', async () => {
    const saved = writeSave({ ...emptySave(), done: { 11: '11-90-0000000000-0' } });
    const { host, counts } = hostWith(saved, { friend: unpackLastTenResult('12-102-0010020000-0') });
    render(<LastTen host={host} />);
    await screen.findByText(/Your friend/);
    expect(counts.map((c) => c.event)).toEqual(['nextDay', 'visit']);
    cleanup();
    render(<LastTen host={host} />);
    await screen.findByText(/Your friend/);
    expect(counts).toHaveLength(2);
  });
  it('sends no counts when counting is off', async () => {
    const { host, counts } = hostWith(null, { load: async () => ({ today, counting: false, nextAt: Date.now() + 1000, saved: null }) });
    render(<LastTen host={host} />);
    await begin();
    ANSWER.forEach(([n, to]) => play(n, to));
    expect(counts).toEqual([]);
  });
  it('offers another try when the puzzle does not load', async () => {
    let fail = true;
    const { host } = hostWith(null, { load: async () => { if (fail) throw new Error('offline'); return { today, counting: false, nextAt: 0, saved: null }; } });
    render(<LastTen host={host} />);
    const again = await screen.findByRole('button', { name: 'Try again' });
    fail = false;
    fireEvent.click(again);
    await waitFor(() => expect(screen.getByTestId('lt-start')).toBeTruthy());
  });
});

describe('the practice game', () => {
  const PRACTISED = solveLastTen(PRACTICE)!.map(({ card: n, pile: p }) => [n, p === 'up' ? 'Up' : 'Down'] as const);
  const offer = () => screen.queryByTestId('lt-practice');

  it('is solved without a clock, and nothing of it is saved, counted, sent or shared', async () => {
    const plays = { start: vi.fn(async () => undefined), finish: vi.fn(async () => null), board: vi.fn(async () => null), join: vi.fn(async () => null) };
    const { host, kept, counts, share } = hostWith(null, { plays });
    render(<LastTen host={host} />);
    fireEvent.click(await screen.findByTestId('lt-practice'));
    const before = kept.text;
    expect(screen.getByRole('banner').textContent).toBe('UpNDown DailyPractice · Gentle');
    expect(screen.queryByRole('timer')).toBeNull();
    play(...PRACTISED[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByRole('status').textContent).toBe('All right so far. 9 to go.');
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    PRACTISED.forEach(([n, to]) => play(n, to));
    expect(screen.getByTestId('lt-practised')).toBeTruthy();
    expect(screen.queryByTestId('lt-share')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Go to today\'s puzzle' }));

    // The day's own puzzle is as it was: not begun, its clock at nothing, and practice can be had again.
    expect(screen.getByRole('banner').textContent).toContain('No. 12');
    expect(screen.getByRole('timer').textContent).toBe('0:00');
    expect(screen.getByTestId('lt-start').textContent).toBe('Start');
    expect(offer()).toBeTruthy();
    expect(kept.text).toBe(before);
    expect(counts).toEqual([]);
    expect([plays.start, plays.finish, share].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
    await begin();
    ANSWER.forEach(([n, to]) => play(n, to));
    expect(Object.keys(readSave(kept.text).done)).toEqual(['12']);
  });
  it('can be left part-way', async () => {
    render(<LastTen host={hostWith().host} />);
    fireEvent.click(await screen.findByTestId('lt-practice'));
    play(...PRACTISED[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Leave practice' }));
    await begin();
    expect(card(23)).toBeTruthy();
  });
  it('is not offered to someone who has finished a puzzle, or has begun today\'s', async () => {
    const result = { 11: '11-90-0000000000-0' };
    const now = { no: 12, plays: [], wrong: Array(10).fill(0) as number[], nudges: 0, backs: 0, seconds: 3 };
    for (const known of [{ done: result }, { late: result }, { now }]) {
      render(<LastTen host={hostWith(writeSave({ ...emptySave(), ...known })).host} />);
      await screen.findByTestId('lt-start');
      expect(offer()).toBeNull();
      cleanup();
    }
  });
  it('is the first day\'s puzzle, which is already open', () => {
    const [first] = readFileSync(resolve(import.meta.dirname, '../../../../packages/engine/puzzles/last-ten-open.txt'), 'utf8').split('\n');
    const { up, down, stacks } = PRACTICE;
    expect(first!.split(' ').slice(0, 2)).toEqual(['1', [up, down, ...stacks.flat()].join('.')]);
    expect([PRACTICE.date, PRACTICE.grade]).toEqual(['2026-12-21', 1]);
  });
});

describe('one page among several, open for a long time', () => {
  // Two pages over one store, as two tabs share localStorage.
  function tabs(saved: string | null = null) {
    const shared = { text: saved, day: today, nextAt: Date.now() + 3_600_000 };
    const counts: LastTenCount[] = [];
    const heard = new Set<() => void>();
    const host = (): LastTenHost => {
      let mine: (() => void) | null = null;
      return {
        place: 'site', shareLabel: 'Share', share: async () => 'failed', shareText: () => 'the text', renews: true,
        load: async () => ({ today: shared.day, counting: true, nextAt: shared.nextAt, saved: shared.text }),
        stored: () => shared.text,
        save: (text) => { shared.text = text; heard.forEach((h) => { if (h !== mine) h(); }); },
        watch: (changed) => { mine = changed; heard.add(changed); return () => { heard.delete(changed); }; },
        count: (c) => { counts.push(c); }
      };
    };
    return { shared, counts, host };
  }
  const wake = (): void => { act(() => { document.dispatchEvent(new Event('visibilitychange')); }); };
  const inside = (r: ReturnType<typeof render>) => within(r.container);

  it('does not lose a result to another tab, which shows it too', async () => {
    const { shared, counts, host } = tabs(writeSave({ ...emptySave(), done: { 11: '11-90-0000000000-0' } }));
    const other = render(<LastTen host={host()} />);
    fireEvent.click(await inside(other).findByTestId('lt-start'));
    const first = render(<LastTen host={host()} />);
    const at = inside(first);
    fireEvent.click(await at.findByTestId('lt-start'));
    ANSWER.forEach(([n, to]) => {
      fireEvent.click(at.getByRole('button', { name: new RegExp(`^${n}(,|$)`) }));
      fireEvent.click(at.getByRole('button', { name: new RegExp(`^${to} pile`) }));
    });
    expect(inside(other).getByTestId('lt-done')).toBeTruthy();
    expect(Object.keys(readSave(shared.text).done)).toEqual(['11', '12']);
    expect(counts.map((c) => c.event)).toEqual(['nextDay', 'start', 'finish']);
  });
  it('joins two saves without losing either', () => {
    const base = emptySave();
    const now = { no: 12, plays: [], wrong: Array(10).fill(0) as number[], nudges: 0, backs: 0, seconds: 3 };
    const joined = mergeSaves({ ...base, now, done: { 1: '1-9-0000000000-0' }, counted: { start: 5 } }, { ...base, done: { 2: '2-9-0000000000-0' }, counted: { start: 4, share: 4 }, seen: ['x'] }, 'now');
    expect(joined).toEqual({ ...base, done: { 1: '1-9-0000000000-0', 2: '2-9-0000000000-0' }, now, counted: { start: 5, share: 4 }, seen: ['x'] });
    expect(mergeSaves({ ...base, now }, { ...base, done: { 12: '12-9-0000000000-0' } }, 'now').now).toBeNull();
  });
  it('shows the new day\'s puzzle after a night left open, but leaves a game alone', async () => {
    const { shared, host } = tabs();
    render(<LastTen host={host()} />);
    await screen.findByText(/No\. 12/);
    vi.spyOn(Date, 'now').mockReturnValue(shared.nextAt + 5);
    shared.day = { ...today, no: 13 };
    shared.nextAt += 86_400_000;
    wake();
    await screen.findByText(/No\. 13/);
    await begin();
    vi.spyOn(Date, 'now').mockReturnValue(shared.nextAt + 2 * 3_600_000);
    shared.day = { ...today, no: 14 };
    wake();
    // Finished two hours into the next day: shown, but no part of a run.
    ANSWER.forEach(([n, to]) => play(n, to));
    expect(screen.getByTestId('lt-done')).toBeTruthy();
    expect(readSave(shared.text)).toMatchObject({ done: {}, now: null });
  });
  it('saves the clock on leaving, so a reload does not turn it back', async () => {
    const { shared, host } = tabs();
    render(<LastTen host={host()} />);
    await begin();
    expect(readSave(shared.text).now).toMatchObject({ no: 12, plays: [] });
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 9_000);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    wake();
    expect(readSave(shared.text).now!.seconds).toBeGreaterThan(8);
  });
  it('ignores the second click of a double click, shows the finished board, and lets a result be copied by hand', async () => {
    const { host } = tabs();
    const first = render(<LastTen host={host()} />);
    await begin();
    fireEvent.click(card(23), { detail: 1 });
    fireEvent.click(card(23), { detail: 2 });
    fireEvent.click(pile('Down'));
    expect(pile('Down').textContent).toContain('23');
    ANSWER.slice(1).forEach(([n, to]) => play(n, to));
    first.unmount();
    render(<LastTen host={host()} />);
    await screen.findByTestId('lt-done');
    expect([pile('Up').textContent, pile('Down').textContent]).toEqual([expect.stringContaining('90'), expect.stringContaining('28')]);
    await act(async () => { fireEvent.click(screen.getByTestId('lt-share')); });
    expect((screen.getByLabelText('Your result, to copy') as HTMLTextAreaElement).value).toBe('the text');
  });
});

it('the front page says how today stands', () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-01T18:00:00Z'));
  const say = (done: Record<string, string>): string => {
    localStorage.setItem(LAST_TEN_KEY, writeSave({ ...emptySave(), done }));
    render(<LastTenLink />);
    const text = screen.getByTestId('last-ten-link').textContent!;
    cleanup();
    return text;
  };
  expect(say({})).toContain('today\'s puzzle');
  expect(say({ 10: '10-9-0000000000-0', 11: '11-9-0000000000-0' })).toContain('Keep your 2-day run going.');
  expect(say({ 12: '12-102-0000000000-0' })).toBe('UpNDown Daily · solved in 1:42The next one opens in about 12 hours.Easiest on Monday, hardest on Sunday: a tribute to the New York Times crossword.');
  localStorage.clear();
});

it('opening a friend\'s link leaves the plain address behind, and a reload still knows the friend', () => {
  history.replaceState(null, '', '/daily/r/12-102-0010020000-0');
  expect(takeFriend()?.seconds).toBe(102);
  expect(location.pathname).toBe('/daily');
  expect(takeFriend()?.seconds).toBe(102);
  history.replaceState(null, '', '/');
});

describe('what is kept', () => {
  it('survives damage', () => {
    for (const bad of [null, '', '{', '[]', '{"done":{"3":"4-1-0000000000-0"},"now":{"no":1}}', `{"now":{"no":12,"plays":[null],"wrong":[${Array(10).fill(0).join()}],"nudges":0,"seconds":1}}`]) expect(readSave(bad)).toEqual({ ...emptySave(), player: expect.any(String) });
  });
  it('counts days in a row, alive until today is over', () => {
    const done = Object.fromEntries([8, 10, 11].map((no) => [no, packLastTenResult({ no, seconds: 9, wrong: Array(10).fill(0) as number[], nudges: 0 })]));
    const save = { ...emptySave(), done };
    expect([11, 12, 13, 9].map((no) => lastTenStreak(save, no))).toEqual([2, 2, 0, 1]);
  });
  it('makes a daily reminder from tomorrow', () => {
    const text = reminderCalendar(12, 'https://x.test/last-ten', new Date(2027, 0, 31, 8, 5));
    expect(text).toContain('DTSTART:20270201T080500\r\n');
    expect(text).toContain('RRULE:FREQ=DAILY');
  });
});

it('a shared result is one line and a link, read back from the path', () => {
  const result = unpackLastTenResult('12-102-0010020000-0')!;
  expect(shareText(result)).toBe(`I solved UpNDown Daily No. 12 in 1:42. 3 wrong turns. Can you beat it? Ten cards, two minutes, free:\n${location.origin}/daily/r/12-102-0010020000-0`);
  expect(linkedResult('/daily/r/12-102-0010020000-0')).toEqual(result);
  expect(linkedResult('/daily')).toBeNull();
});

describe('days, take-backs and the fastest five', () => {
  const yesterday = { ...today, no: 11, date: '2026-12-31' };
  const nobody = { no: 12, top: [], solved: 0, mine: null };
  const me = '5b0c9d2e-1f7a-4c3b-9a55-0f2f6b1f0a01';
  const kept = (extra: object = {}): string => writeSave({ ...emptySave(), player: me, ...extra });
  function withDays(saved: string | null, extra: Partial<LastTenHost> = {}) {
    const plays = {
      start: vi.fn(async () => undefined),
      finish: vi.fn<NonNullable<LastTenHost['plays']>['finish']>(async (p) => ({ no: p.no, top: [{ place: 1, name: null, seconds: 41, me: true }], solved: 1, mine: { place: 1, seconds: 41 } })),
      board: vi.fn(async (no: number) => ({ ...nobody, no })),
      join: vi.fn<NonNullable<LastTenHost['plays']>['join']>(async () => [])
    };
    return { ...hostWith(saved, { renews: true, past: async (no) => { if (no !== 11) throw new Error('none'); return yesterday; }, plays, ...extra }), plays };
  }

  it('sends the whole play, with take-backs and checks, and shows the place it earned', async () => {
    const { host, plays, kept: stored } = withDays(kept());
    render(<LastTen host={host} />);
    expect((await screen.findByText('Nobody yet. The first place is open.'))).toBeTruthy();
    await begin();
    expect(plays.start).toHaveBeenCalledWith({ player: me, no: 12, place: 'site', begun: false });
    play(23, 'Down');
    fireEvent.click(screen.getByRole('button', { name: 'Take back' }));
    play(23, 'Down');
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    ANSWER.slice(1).forEach(([n, to]) => play(n, to));
    expect(await screen.findByText('Fastest today, with no help.')).toBeTruthy();
    expect(plays.finish).toHaveBeenCalledOnce();
    expect(plays.finish.mock.calls[0]![0]).toMatchObject({ player: me, no: 12, backs: 1, checks: 1, plays: ['23d', '92u', '33d', '31d', '41d', '37d', '28d', '82u', '72u', '90u'] });
    expect(readSave(stored.text)).toMatchObject({ backs: { 12: 1 }, unsent: [] });
    expect(screen.getByRole('button', { name: /^1 January 2027, solved in 0:01, 1\stake-back, 1\scheck$/ })).toBeTruthy();
  });
  it('keeps a finish the server did not answer for, and sends it next time', async () => {
    const { host, plays, kept: stored } = withDays(kept());
    plays.finish.mockResolvedValueOnce(null);
    render(<LastTen host={host} />);
    await begin();
    ANSWER.forEach(([n, to]) => play(n, to));
    await waitFor(() => expect(plays.finish).toHaveBeenCalledOnce());
    expect(readSave(stored.text).unsent).toHaveLength(1);
    cleanup();
    render(<LastTen host={host} />);
    await waitFor(() => expect(readSave(stored.text).unsent).toHaveLength(0));
    expect(plays.finish).toHaveBeenCalledTimes(2);
  });
  it('opens a missed day from the calendar, which leaves today\'s game and the streak alone', async () => {
    const { host, kept: stored, counts } = withDays(kept());
    render(<LastTen host={host} />);
    await begin();
    play(23, 'Down');
    cleanup();
    render(<LastTen host={host} />);
    fireEvent.click(await screen.findByRole('button', { name: 'The month before' }));
    fireEvent.click(screen.getByRole('button', { name: '31 December 2026, missed, play it now' }));
    await screen.findByText(/A missed day fills your calendar/);
    expect(screen.getByTestId('lt-start').textContent).toBe('Start');
    await begin();
    ANSWER.forEach(([n, to]) => play(n, to));
    expect(await screen.findByRole('button', { name: /^31 December 2026, solved later in/ })).toBeTruthy();
    const save = readSave(stored.text);
    expect([Object.keys(save.done), Object.keys(save.late), save.now?.no, save.now?.plays.length]).toEqual([[], ['11'], 12, 1]);
    expect(counts.map((c) => c.event)).toEqual(['start']);
    fireEvent.click(screen.getByRole('button', { name: 'Back to today\'s puzzle' }));
    expect((await screen.findByTestId('lt-start')).textContent).toBe('Carry on');
  });
  it('brings an account\'s days in on signing in, and leaves them behind on signing out', async () => {
    let who: string | null = 'user-1';
    const Account: LastTenHost['Account'] = ({ onUser }) => <button type="button" onClick={() => onUser(who)}>who</button>;
    const { host, plays, kept: stored } = withDays(kept({ done: { 11: '11-90-0000000000-0' } }), { Account });
    plays.join.mockResolvedValue([{ code: '10-75-0010000000-1', backs: 2, late: false }, { code: '11-90-0000000000-0', backs: 0, late: false }]);
    render(<LastTen host={host} />);
    fireEvent.click(await screen.findByText('who'));
    await waitFor(() => expect(Object.keys(readSave(stored.text).done)).toEqual(['10', '11']));
    expect(plays.join).toHaveBeenCalledWith(me, [{ code: '11-90-0000000000-0', backs: 0, late: false }]);
    fireEvent.click(screen.getByRole('button', { name: 'The month before' }));
    expect(screen.getByRole('button', { name: /^30 December 2026, solved in 1:15, 2\stake-backs, 1\scheck$/ })).toBeTruthy();
    who = null;
    fireEvent.click(screen.getByText('who'));
    await waitFor(() => expect(readSave(stored.text).done).toEqual({}));
    expect(readSave(stored.text).player).not.toBe(me);
  });
  it('has a way to the statistics for the owner only, and not during a game', async () => {
    let owner = false;
    const Account: LastTenHost['Account'] = ({ onUser }) => <button type="button" onClick={() => onUser('ada', owner)}>who</button>;
    render(<LastTen host={withDays(kept(), { Account }).host} />);
    fireEvent.click(await screen.findByText('who'));
    expect(screen.queryByRole('link', { name: 'Stats' })).toBeNull();
    owner = true;
    fireEvent.click(screen.getByText('who'));
    expect(screen.getByRole('link', { name: 'Stats' }).getAttribute('href')).toBe('/daily/stats');
    fireEvent.click(screen.getByTestId('lt-start'));
    expect(screen.queryByRole('link', { name: 'Stats' })).toBeNull();
  });
  it('keeps the open day on the board when an account\'s days arrive late', async () => {
    let answer: (past: never[]) => void = () => undefined;
    const Account: LastTenHost['Account'] = ({ onUser }) => <button type="button" onClick={() => onUser('ada')}>who</button>;
    const other = { ...yesterday, ...unpackLastTen('79.65.53.36.93.84.56.28.63.31.83.73')! };
    const { host, plays, kept: stored } = withDays(kept(), { Account, past: async () => other });
    plays.join.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    render(<LastTen host={host} />);
    fireEvent.click(await screen.findByText('who'));
    fireEvent.click(screen.getByRole('button', { name: 'The month before' }));
    fireEvent.click(screen.getByRole('button', { name: /^31 December 2026, missed/ }));
    await screen.findByText(/A missed day/);
    await act(async () => { answer([]); });
    expect(readSave(stored.text).account).toBe('ada');
    await begin();
    expect(pile('Up').textContent).toContain('79');
  });
  it('keeps a solve made before it was known who is here, and leaves the last person\'s days behind', async () => {
    const Account: LastTenHost['Account'] = ({ onUser }) => <button type="button" onClick={() => onUser(null)}>who</button>;
    const { host, plays, kept: stored } = withDays(kept({ account: 'ada', done: { 11: '11-90-0000000000-0' } }), { Account });
    render(<LastTen host={host} />);
    await begin();
    play(23, 'Down');
    fireEvent.click(screen.getByText('who'));
    ANSWER.slice(1).forEach(([n, to]) => play(n, to));
    await waitFor(() => expect(plays.finish).toHaveBeenCalledOnce());
    expect(plays.finish.mock.calls[0]![0].player).toBe(me);
    fireEvent.click(screen.getByText('who'));
    const save = readSave(stored.text);
    expect([Object.keys(save.done), save.account]).toEqual([['12'], null]);
    expect(save.player).not.toBe(me);
    expect(screen.getByTestId('lt-done')).toBeTruthy();
  });
  it('never mixes two people\'s saves, and keeps an on-time day the server heard of late', () => {
    const now = { no: 12, plays: [], wrong: Array(10).fill(0) as number[], nudges: 0, backs: 0, seconds: 3 };
    const ada = { ...emptySave(), account: 'ada', done: { 11: '11-90-0000000000-0' }, now };
    const guest = emptySave();
    expect(mergeSaves(ada, guest, 'now')).toEqual({ ...guest, now });
    expect(mergeSaves(ada, guest, null)).toEqual(guest);
    expect(joinPast(ada, [{ code: '11-90-0000000000-0', backs: 0, late: true }])).toMatchObject({ done: { 11: '11-90-0000000000-0' }, late: {} });
  });
  it('sends a lost start again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { host, plays } = withDays(kept());
    plays.start.mockRejectedValueOnce(new Error('offline'));
    render(<LastTen host={host} />);
    await begin();
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(plays.start).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
  it('counts places in words people use', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 102, 111].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '102nd', '111th']);
  });
  it('says where an earlier day played now would have placed', async () => {
    const { host, plays } = withDays(kept({ done: { 12: '12-30-0000000000-0' } }));
    plays.board.mockResolvedValue({ no: 12, top: [], solved: 9, mine: { bar: 'late', would: 3 } } as never);
    render(<LastTen host={host} />);
    expect(await screen.findByText('You would have been 3rd fastest that day.')).toBeTruthy();
    expect(screen.getByText(/The list closed when this puzzle's day ended/)).toBeTruthy();
  });
  it('says why a time is not listed, and names no guest', async () => {
    const top = [{ place: 1, name: 'Ada L', seconds: 41, me: false }, { place: 2, name: null, seconds: 50, me: false }];
    const { host, plays } = withDays(kept({ done: { 12: '12-30-0000000000-0' } }));
    plays.board.mockResolvedValue({ no: 12, top, solved: 9, mine: { bar: 'address' } } as never);
    render(<LastTen host={host} />);
    expect(await screen.findByText(/Only the first play from a connection is listed/)).toBeTruthy();
    expect(screen.getAllByRole('listitem').slice(0, 2).map((li) => li.textContent)).toEqual(['1Ada L0:41', '2Guest0:50']);
  });
});
