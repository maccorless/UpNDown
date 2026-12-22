import { createDecipheriv } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { countLastTenAnswers } from '@upndown/engine';
import { lastTenDate, unpackLastTen } from '@upndown/shared-types';

// Unlocks the puzzles (packages/engine/tools/last-ten-bank.ts says how they are locked) into a file only the server bundle reads.
const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const puzzles = here('../../packages/engine/puzzles/');

export function unlock(file: Buffer, keyText: string): string {
  const key = Buffer.from(keyText.trim(), 'base64url');
  if (key.length !== 32) throw new Error('LAST_TEN_KEY is not 32 bytes in base64url.');
  const decipher = createDecipheriv('aes-256-gcm', key, file.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(file.subarray(12, 28));
  try {
    return Buffer.concat([decipher.update(file.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('LAST_TEN_KEY does not open the puzzle bank.');
  }
}
export function readLines(text: string): string[] {
  return text.trim().split('\n').map((line, i) => {
    const [no, packed = ''] = line.split(' ');
    const puzzle = unpackLastTen(packed);
    if (Number(no) !== i + 1 || !puzzle || countLastTenAnswers(puzzle, 2) !== 1) throw new Error(`Line ${i + 1} is not puzzle ${i + 1} with one answer.`);
    return packed;
  });
}

/** Needs the key when `release`; otherwise the first weeks do. */
export function writeBank(release: boolean): string[] {
  const key = process.env.LAST_TEN_KEY;
  let lines: string[];
  if (key) {
    lines = readLines(unlock(readFileSync(`${puzzles}last-ten-bank.enc`), key));
  } else {
    if (release) throw new Error('LAST_TEN_KEY is not set. An upload without it would run out of puzzles in a few weeks. For a trial run, use: LAST_TEN_SHORT=yes');
    const open = process.env.LAST_TEN_OPEN_FILE ?? `${puzzles}last-ten-open.txt`;
    if (!existsSync(open)) throw new Error(`No puzzles: ${open} is missing.`);
    lines = readLines(readFileSync(open, 'utf8'));
    console.warn(`\n${'!'.repeat(78)}\n  LAST_TEN_KEY IS NOT SET. This build holds only ${lines.length} puzzles, the last for ${lastTenDate(lines.length)}.\n  Do not publish it. See OWNER.md.\n${'!'.repeat(78)}\n`);
  }
  mkdirSync(here('../generated'), { recursive: true });
  writeFileSync(here('../generated/bank.ts'), `// Made by build/bank.ts. Holds coming puzzles: never commit it, never import it outside src/server.\nexport const LAST_TEN_LINES: readonly string[] = ${JSON.stringify(lines)};\n`);
  console.log(`Puzzles: ${lines.length}, until ${lastTenDate(lines.length)}.`);
  return lines;
}
