// Replaces some coming days' puzzles with spare ones, for when they have been seen, and locks the bank again under the same key.
//   npx tsx tools/last-ten-swap.ts --key <key file> --spare <file> --from <no> --to <no> [--avoid <file of puzzles used elsewhere>]
// Every other day keeps its puzzle. Each new one is about as hard as the one it replaces, unlike every other in the bank, and passes
// what the first ones passed. The spare file loses what was used. The open file keeps only the days before --from.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lastTenDate, lastTenToday, unpackLastTen } from '@upndown/shared-types';
import { countLastTenAnswers, measureLastTen } from '../src/index.js';

const args = process.argv.slice(2);
const flag = (name: string): string => { const at = args.indexOf(name); return at < 0 ? '' : args[at + 1] ?? ''; };
const [keyFile, spareFile, avoidFile, from, to] = [flag('--key'), flag('--spare'), flag('--avoid'), Number(flag('--from')), Number(flag('--to'))];
if (!keyFile || !spareFile || !Number.isInteger(from) || !Number.isInteger(to) || from > to) throw new Error('Usage: last-ten-swap.ts --key <file> --spare <file> --from <no> --to <no> [--avoid <file>]');
if (from <= lastTenToday(Date.now()) + 1) throw new Error('Only days well ahead may change');

const dir = fileURLToPath(new URL('../puzzles/', import.meta.url));
const key = Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'base64url');
const locked = readFileSync(`${dir}last-ten-bank.enc`);
const decipher = createDecipheriv('aes-256-gcm', key, locked.subarray(0, 12), { authTagLength: 16 });
decipher.setAuthTag(locked.subarray(12, 28));
const read = (text: string): string[][] => text.trim().split('\n').map((l) => l.trim().split(/\s+/));
const bank = read(Buffer.concat([decipher.update(locked.subarray(28)), decipher.final()]).toString('utf8'));
if (to > bank.length) throw new Error(`The bank ends at ${bank.length}`);
const spare = read(readFileSync(spareFile, 'utf8'));
const avoid = new Set(avoidFile ? read(readFileSync(avoidFile, 'utf8')).flat() : []);

// As last-ten-bank.ts has it: at most seven of twelve numbers shared, also with one turned upside down.
const numbers = (text: string): number[] => text.split('.').map(Number);
const seen = bank.map((l) => new Set(numbers(l[1]!)));
const alike = (text: string): boolean => {
  const n = numbers(text);
  return seen.some((s) => n.filter((v) => s.has(v)).length > 7 || n.filter((v) => s.has(101 - v)).length > 7);
};
const fits = (text: string, weekday: number): boolean => {
  const puzzle = unpackLastTen(text);
  const m = puzzle && countLastTenAnswers(puzzle, 2) === 1 ? measureLastTen(puzzle) : null;
  return m !== null && m.lookAhead <= 4 && m.obvious < 1 && (weekday < 2 ? !m.openingTrap : m.openingLookAhead <= 2);
};
const used = new Set<string>();
for (let no = from; no <= to; no += 1) {
  const old = Number(bank[no - 1]![2]);
  const next = spare.filter(([p]) => !used.has(p!) && !avoid.has(p!)).sort((a, b) => Math.abs(Number(a[1]) - old) - Math.abs(Number(b[1]) - old))
    .find(([p, d]) => Math.abs(Number(d) - old) < 0.1 && !alike(p!) && fits(p!, (no - 1) % 7));
  if (!next) throw new Error(`No spare puzzle fits No. ${no}`);
  used.add(next[0]!);
  bank[no - 1] = [String(no), next[0]!, next[1]!];
  seen.push(new Set(numbers(next[0]!)));
}

const lines = bank.map((l) => l.join(' '));
const nonce = randomBytes(12);
const cipher = createCipheriv('aes-256-gcm', key, nonce);
const body = Buffer.concat([cipher.update(`${lines.join('\n')}\n`, 'utf8'), cipher.final()]);
writeFileSync(`${dir}last-ten-bank.enc`, Buffer.concat([nonce, cipher.getAuthTag(), body]));
const open = read(readFileSync(`${dir}last-ten-open.txt`, 'utf8')).length;
writeFileSync(`${dir}last-ten-open.txt`, `${lines.slice(0, Math.min(open, from - 1)).join('\n')}\n`);
writeFileSync(spareFile, `${spare.filter(([p]) => !used.has(p!)).map((l) => l.join(' ')).join('\n')}\n`);
console.log(`${used.size} puzzles replaced, ${lastTenDate(from)} to ${lastTenDate(to)}.`);
