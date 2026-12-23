import { describe, expect, it } from 'vitest';
import {
  LAST_TEN_EPOCH, LAST_TEN_SAMPLE, lastTenCardSvg, lastTenDayOf, lastTenOpens, lastTenToday, lastTenCountSchema, lastTenDate, lastTenGrade, lastTenNumber, lastTenVerdict, packLastTen,
  packLastTenResult, unpackLastTen, unpackLastTenResult
} from '../src/index.js';

const packed = '67.44.23.41.72.90.92.33.37.31.28.82';

describe('UpNDown Daily days', () => {
  it('numbers days from the first puzzle, a Monday', () => {
    expect(lastTenNumber(LAST_TEN_EPOCH)).toBe(1);
    expect(new Date(`${LAST_TEN_EPOCH}T00:00:00Z`).getUTCDay()).toBe(1);
    expect(lastTenNumber('2026-12-20')).toBeNull();
    expect(lastTenNumber('2026-02-30')).toBeNull();
    for (const no of [1, 2, 366, 3752]) expect(lastTenNumber(lastTenDate(no))).toBe(no);
  });
  it('is easiest on Monday and hardest on Sunday', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(lastTenGrade)).toEqual([1, 2, 2, 3, 4, 4, 5, 1]);
  });
});

describe('the day', () => {
  it('changes at midnight in Chicago, in winter and in summer', () => {
    expect(new Date(lastTenOpens(1)).toISOString()).toBe('2026-12-21T06:00:00.000Z');
    expect(new Date(lastTenOpens(lastTenNumber('2027-07-01')!)).toISOString()).toBe('2027-07-01T05:00:00.000Z');
    expect(lastTenDayOf(Date.parse('2026-12-24T05:59:59Z'))).toBe('2026-12-23');
    expect(lastTenToday(Date.parse('2026-12-20T12:00:00Z'))).toBe(0);
  });
  it('has every puzzle open the moment the one before closes, clock changes included', () => {
    const lengths = new Set<number>();
    for (let no = 1; no <= 3752; no += 1) {
      const at = lastTenOpens(no);
      if (lastTenToday(at) !== no || lastTenToday(at - 1) !== no - 1) throw new Error(`No. ${no}`);
      lengths.add((lastTenOpens(no + 1) - at) / 3_600_000);
    }
    expect([...lengths].sort()).toEqual([23, 24, 25]);
  });
});

describe('packing', () => {
  it('packs a puzzle and reads it back', () => {
    const puzzle = unpackLastTen(packed)!;
    expect(puzzle).toEqual({ up: 67, down: 44, stacks: [[23, 41, 72, 90], [92, 33, 37], [31, 28, 82]] });
    expect(packLastTen(puzzle)).toBe(packed);
  });
  it('refuses cards out of range, repeated or missing', () => {
    for (const bad of ['', packed.replace('23', '1'), packed.replace('23', '67'), `${packed}.5`, packed.replace('.82', ''), '<b>']) expect(unpackLastTen(bad)).toBeNull();
  });
  it('packs a result and reads it back, capping what is too large', () => {
    const result = { no: 12, seconds: 102, wrong: [0, 0, 1, 0, 0, 2, 0, 0, 0, 0], nudges: 1 };
    expect(packLastTenResult(result)).toBe('12-102-0010020000-1');
    expect(unpackLastTenResult('12-102-0010020000-1')).toEqual(result);
    expect(unpackLastTenResult(packLastTenResult({ ...result, seconds: 1e9, wrong: result.wrong.map(() => 40), nudges: 40 }))).toEqual({ no: 12, seconds: 5999, wrong: result.wrong.map(() => 9), nudges: 9 });
  });
  it('refuses anything else as a result', () => {
    for (const bad of ['', '0-1-0000000000-0', '1-9999-0000000000-0', '1-1-000000000-0', '1-1-0000000000-0"><script>', '1-1-0000000000-10']) expect(unpackLastTenResult(bad)).toBeNull();
  });
});

describe('the picture and its words', () => {
  it('says how it went', () => {
    const r = unpackLastTenResult('12-102-0000000000-0')!;
    expect(lastTenVerdict(r)).toBe('Not one wrong turn');
    expect(lastTenVerdict({ ...r, wrong: [1, ...r.wrong.slice(1)] })).toBe('1 wrong turn');
    expect(lastTenVerdict({ ...r, nudges: 1 })).toBe('Solved with a check');
    expect(lastTenVerdict({ ...r, nudges: 2 })).toBe('Solved with 2 checks');
  });
  it('shows the sample board, and the result and special plays only when there is a result', () => {
    const plain = lastTenCardSvg(12, null, 2);
    const shown = [...plain.matchAll(/>(\d+)<\/text>/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
    expect(shown).toEqual([LAST_TEN_SAMPLE.up, ...LAST_TEN_SAMPLE.stacks.flat(), LAST_TEN_SAMPLE.down]);
    expect(plain).not.toContain('special');
    expect(plain).not.toContain('1:42');
    const result = unpackLastTenResult('12-102-0010020000-0');
    expect(lastTenCardSvg(12, result)).toContain('>1:42</text>');
    expect(lastTenCardSvg(12, result)).not.toContain('special');
    expect(lastTenCardSvg(12, result, 1)).toContain('>1 special play (10-back)<');
    expect(lastTenCardSvg(12, result, 3)).toContain('>3 special plays (10-back)<');
  });
});

it('counts name an event, a place and a puzzle, and nothing about who', () => {
  expect(lastTenCountSchema.safeParse({ event: 'finish', place: 'embed', no: 3, seconds: 90 }).success).toBe(true);
  expect(lastTenCountSchema.safeParse({ event: 'finish', place: 'embed', no: 3, user: 'x' }).success).toBe(false);
  expect(lastTenCountSchema.safeParse({ event: 'other', place: 'site', no: 3 }).success).toBe(false);
});
