import { describe, expect, it } from 'vitest';
import {
  LAST_TEN_EPOCH, lastTenCardSvg, lastTenCountSchema, lastTenDate, lastTenGrade, lastTenNumber, lastTenVerdict, packLastTen,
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
  const day = { no: 12, date: '2027-01-01', grade: 4, ...unpackLastTen(packed)! };
  it('says how it went', () => {
    const r = unpackLastTenResult('12-102-0000000000-0')!;
    expect(lastTenVerdict(r)).toBe('Not one wrong turn');
    expect(lastTenVerdict({ ...r, wrong: [1, ...r.wrong.slice(1)] })).toBe('1 wrong turn');
    expect(lastTenVerdict({ ...r, nudges: 1 })).toBe('Solved with a check');
    expect(lastTenVerdict({ ...r, nudges: 2 })).toBe('Solved with 2 checks');
  });
  it('shows every number of the board, and the result only when there is one', () => {
    const plain = lastTenCardSvg(day, null);
    for (const n of packed.split('.')) expect(plain).toContain(`>${n}</text>`);
    expect(plain).not.toContain('1:42');
    expect(lastTenCardSvg(day, unpackLastTenResult('12-102-0010020000-0'))).toContain('>1:42</text>');
  });
});

it('counts name an event, a place and a puzzle, and nothing about who', () => {
  expect(lastTenCountSchema.safeParse({ event: 'finish', place: 'embed', no: 3, seconds: 90 }).success).toBe(true);
  expect(lastTenCountSchema.safeParse({ event: 'finish', place: 'embed', no: 3, user: 'x' }).success).toBe(false);
  expect(lastTenCountSchema.safeParse({ event: 'other', place: 'site', no: 3 }).success).toBe(false);
});
