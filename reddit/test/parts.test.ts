import { createCipheriv, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readLines, unlock } from '../build/bank.js';
import { makeArt } from '../build/art.js';
import { boardPng } from '../src/server/picture.js';
import { openBank } from '../src/server/bank.js';
import { SaveQueue } from '../src/client/save-queue.js';
import { DAY_2, LINES } from './fakes.js';

describe('the puzzle bank', () => {
  const text = LINES.map((line, i) => `${i + 1} ${line} 1`).join('\n');
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(text), cipher.final()]);
  const file = Buffer.concat([nonce, cipher.getAuthTag(), body]);
  it('opens with its key only', () => {
    expect(readLines(unlock(file, key.toString('base64url')))).toEqual(LINES);
    expect(() => unlock(file, randomBytes(32).toString('base64url'))).toThrow('does not open');
    expect(() => unlock(file, 'short')).toThrow('32 bytes');
  });
  it('refuses lines out of order or with more than one answer', () => {
    expect(() => readLines(text.replace('2 37', '3 37'))).toThrow('Line 2');
    expect(() => readLines('1 2.99.10.20.30.40.50.60.70.80.90.95 1')).toThrow('Line 1');
  });
});

describe('the preview picture', () => {
  it('is a PNG of the right size, small enough to send, and different every day', () => {
    const art = makeArt();
    const bank = openBank(LINES);
    const [one, two] = [1, 2].map((no) => boardPng(bank.playable(no, DAY_2)!, art)) as [Buffer, Buffer];
    expect(one.subarray(1, 4).toString()).toBe('PNG');
    expect([one.readUInt32BE(16), one.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(one.length).toBeLessThan(200_000);
    expect(one.equals(two)).toBe(false);
  });
});

describe('the save queue', () => {
  it('sends the latest, one at a time, and tries again', async () => {
    const sent: number[] = [];
    let fail = 1;
    const queue = new SaveQueue<number>(async (n) => { await Promise.resolve(); if (fail > 0) { fail -= 1; return 'again'; } sent.push(n); return 'done'; }, async () => undefined);
    queue.put(1);
    await queue.idle();
    queue.put(2); queue.put(3); queue.put(4);
    await queue.idle();
    expect(sent.at(-1)).toBe(4);
    expect(sent).not.toContain(3);
    expect(sent[0]).toBe(1);
  });
});
