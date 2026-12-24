// Makes the bank of daily puzzles from what last-ten-find.ts found, and locks it.
//   npx tsx tools/last-ten-bank.ts <found.jsonl ...> --key <key file> [--spare <file>]
// Writes puzzles/last-ten-open.txt (the days already past and today's, readable) and puzzles/last-ten-bank.enc (all of them, AES-256-GCM: 12 bytes
// of nonce, 16 of tag, then the text). This repository is public, so the coming years' puzzles are only here locked. The key
// file is made when missing; it goes in the server's LAST_TEN_KEY and is never committed. Puzzles left over go in the spare file.
import { createCipheriv, randomBytes, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LAST_TEN_WEEK_GRADES, lastTenDate, lastTenToday, unpackLastTen } from '@upndown/shared-types';
import { countLastTenAnswers, type LastTenMeasure } from '../src/index.js';

type Found = LastTenMeasure & { puzzle: string; appeal: number };
const WEEKS = 536; // Ten years and a quarter, so a launch a few weeks late still has ten.

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
const keyFile = flag('--key');
const spareFile = flag('--spare');
if (!keyFile || args.length === 0) throw new Error('Usage: last-ten-bank.ts <found.jsonl ...> --key <key file> [--spare <file>]');

// No two puzzles alike: at most seven of their twelve numbers shared, also when one is turned upside down (every v as 101 - v).
const numbers = (text: string): number[] => text.split('.').map(Number);
const found = args.flatMap((file) => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Found))
  .sort((a, b) => b.appeal - a.appeal);
const kept: Found[] = [];
const seen: Set<number>[] = [];
for (const f of found) {
  const n = numbers(f.puzzle);
  const turned = n.map((v) => 101 - v);
  if (seen.some((s) => n.filter((v) => s.has(v)).length > 7 || turned.filter((v) => s.has(v)).length > 7)) continue;
  seen.push(new Set(n));
  kept.push(f);
}

// Seven equal bands of difficulty, Monday's the easiest. The most appealing of each band are used, in random order.
kept.sort((a, b) => a.difficulty - b.difficulty);
const size = Math.floor(kept.length / 7);
if (size < WEEKS) throw new Error(`Only ${kept.length} different puzzles, ${7 * WEEKS} needed`);
const spare: Found[] = [];
const byDay = LAST_TEN_WEEK_GRADES.map((_, day) => {
  // Monday's and Tuesday's sensible first play is always right.
  const band = kept.slice(day * size, (day + 1) * size).filter((f) => day > 1 || !f.openingTrap).sort((a, b) => b.appeal - a.appeal);
  if (band.length < WEEKS) throw new Error(`Day ${day + 1} of the week has only ${band.length} puzzles, ${WEEKS} needed`);
  spare.push(...band.slice(WEEKS));
  const used = band.slice(0, WEEKS);
  for (let i = used.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [used[i], used[j]] = [used[j]!, used[i]!];
  }
  return used;
});
const lines: string[] = [];
for (let week = 0; week < WEEKS; week += 1) {
  for (const used of byDay) {
    const { puzzle, difficulty } = used[week]!;
    if (countLastTenAnswers(unpackLastTen(puzzle)!) !== 1) throw new Error(`Not one answer: ${puzzle}`);
    lines.push(`${lines.length + 1} ${puzzle} ${difficulty.toFixed(2)}`);
  }
}

if (!existsSync(keyFile)) writeFileSync(keyFile, `${randomBytes(32).toString('base64url')}\n`, { mode: 0o600 });
const key = Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'base64url');
const nonce = randomBytes(12);
const cipher = createCipheriv('aes-256-gcm', key, nonce);
const body = Buffer.concat([cipher.update(`${lines.join('\n')}\n`, 'utf8'), cipher.final()]);
const dir = fileURLToPath(new URL('../puzzles/', import.meta.url));
mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}last-ten-bank.enc`, Buffer.concat([nonce, cipher.getAuthTag(), body]));
writeFileSync(`${dir}last-ten-open.txt`, `${lines.slice(0, Math.max(1, lastTenToday(Date.now()))).join('\n')}\n`);
if (spareFile) writeFileSync(spareFile, `${spare.map((f) => `${f.puzzle} ${f.difficulty.toFixed(2)}`).join('\n')}\n`);
console.log(`${lines.length} puzzles, ${lastTenDate(1)} to ${lastTenDate(lines.length)}; ${spare.length} spare; ${found.length - kept.length} too alike.`);
