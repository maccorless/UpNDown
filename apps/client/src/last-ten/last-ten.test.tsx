import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packLastTenResult, unpackLastTen, unpackLastTenResult, type LastTenCount } from '@upndown/shared-types';
import { LastTen } from './LastTen.js';
import type { LastTenHost } from './host.js';
import { LastTenLink } from './LastTenLink.js';
import { LAST_TEN_KEY, emptySave, lastTenStreak, mergeSaves, readSave, reminderCalendar, writeSave } from './save.js';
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

describe('Last Ten on screen', () => {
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
    const saved = writeSave({ done: { 11: '11-90-0000000000-0' }, now: null, counted: {}, seen: [] });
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
    const { shared, counts, host } = tabs(writeSave({ done: { 11: '11-90-0000000000-0' }, now: null, counted: {}, seen: [] }));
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
    const base = { now: null, seen: [] };
    const now = { no: 12, plays: [], wrong: Array(10).fill(0) as number[], nudges: 0, seconds: 3 };
    const joined = mergeSaves({ ...base, now, done: { 1: '1-9-0000000000-0' }, counted: { start: 5 } }, { ...base, done: { 2: '2-9-0000000000-0' }, counted: { start: 4, share: 4 }, seen: ['x'] }, true);
    expect(joined).toEqual({ done: { 1: '1-9-0000000000-0', 2: '2-9-0000000000-0' }, now, counted: { start: 5, share: 4 }, seen: ['x'] });
    expect(mergeSaves({ ...emptySave(), now }, { ...emptySave(), done: { 12: '12-9-0000000000-0' } }, true).now).toBeNull();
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
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-01T12:00:00Z'));
  const say = (done: Record<string, string>): string => {
    localStorage.setItem(LAST_TEN_KEY, writeSave({ ...emptySave(), done }));
    render(<LastTenLink />);
    const text = screen.getByTestId('last-ten-link').textContent!;
    cleanup();
    return text;
  };
  expect(say({})).toContain('today\'s puzzle');
  expect(say({ 10: '10-9-0000000000-0', 11: '11-9-0000000000-0' })).toContain('Keep your 2-day run going.');
  expect(say({ 12: '12-102-0000000000-0' })).toBe('Last Ten · solved in 1:42The next one opens in about 12 hours.');
  localStorage.clear();
});

it('opening a friend\'s link leaves the plain address behind, and a reload still knows the friend', () => {
  history.replaceState(null, '', '/last-ten/r/12-102-0010020000-0');
  expect(takeFriend()?.seconds).toBe(102);
  expect(location.pathname).toBe('/last-ten');
  expect(takeFriend()?.seconds).toBe(102);
  history.replaceState(null, '', '/');
});

describe('what is kept', () => {
  it('survives damage', () => {
    for (const bad of [null, '', '{', '[]', '{"done":{"3":"4-1-0000000000-0"},"now":{"no":1}}', `{"now":{"no":12,"plays":[null],"wrong":[${Array(10).fill(0).join()}],"nudges":0,"seconds":1}}`]) expect(readSave(bad)).toEqual({ done: {}, now: null, counted: {}, seen: [] });
  });
  it('counts days in a row, alive until today is over', () => {
    const done = Object.fromEntries([8, 10, 11].map((no) => [no, packLastTenResult({ no, seconds: 9, wrong: Array(10).fill(0) as number[], nudges: 0 })]));
    const save = { done, now: null, counted: {}, seen: [] };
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
  expect(shareText(result)).toBe(`I solved Last Ten No. 12 in 1:42. 3 wrong turns. Can you beat it? Ten cards, two minutes, free:\n${location.origin}/last-ten/r/12-102-0010020000-0`);
  expect(linkedResult('/last-ten/r/12-102-0010020000-0')).toEqual(result);
  expect(linkedResult('/last-ten')).toBeNull();
});
