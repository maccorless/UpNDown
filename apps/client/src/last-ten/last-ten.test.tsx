import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packLastTenResult, unpackLastTen, unpackLastTenResult, type LastTenCount } from '@upndown/shared-types';
import { LastTen } from './LastTen.js';
import type { LastTenHost } from './host.js';
import { lastTenStreak, readSave, reminderCalendar, writeSave } from './save.js';
import { linkedResult, shareText } from './web-host.js';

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
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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
    expect(screen.getByRole('status').textContent).toBe('41 and 37 have no way onto a pile now.');
    fireEvent.click(screen.getByRole('button', { name: 'Nudge' }));
    expect(screen.getByRole('status').textContent).toMatch(/^Took back \d\. Everything left is right\.$/);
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
    const saved = writeSave({ done: { 11: '11-90-0000000000-0' }, now: null, counted: {} });
    const { host, counts } = hostWith(saved, { friend: unpackLastTenResult('12-102-0010020000-0') });
    render(<LastTen host={host} />);
    await screen.findByText(/A friend/);
    expect(counts.map((c) => c.event)).toEqual(['nextDay', 'visit']);
    cleanup();
    render(<LastTen host={host} />);
    await screen.findByText(/A friend/);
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

describe('what is kept', () => {
  it('survives damage', () => {
    for (const bad of [null, '', '{', '[]', '{"done":{"3":"4-1-0000000000-0"},"now":{"no":1}}']) expect(readSave(bad)).toEqual({ done: {}, now: null, counted: {} });
  });
  it('counts days in a row, alive until today is over', () => {
    const done = Object.fromEntries([8, 10, 11].map((no) => [no, packLastTenResult({ no, seconds: 9, wrong: Array(10).fill(0) as number[], nudges: 0 })]));
    const save = { done, now: null, counted: {} };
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
  expect(shareText(result)).toBe(`Last Ten No. 12: 1:42. 3 wrong turns.\n${location.origin}/last-ten/r/12-102-0010020000-0`);
  expect(linkedResult('/last-ten/r/12-102-0010020000-0')).toEqual(result);
  expect(linkedResult('/last-ten')).toBeNull();
});
