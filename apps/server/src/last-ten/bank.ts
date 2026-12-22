import { createDecipheriv } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dailyDateOf, lastTenDate, lastTenGrade, lastTenNumber, unpackLastTen, type LastTenDay, type LastTenPuzzle } from '@upndown/shared-types';
import type { Log } from './log.js';

// Every puzzle this server knows, the coming ones included. Only `playable` may answer the public: it knows nothing past today.
export interface LastTenBank {
  readonly size: number;
  /** Any day's puzzle, FUTURE ONES INCLUDED. For paying partners only. */
  any(no: number): LastTenDay | null;
}

const DAY_MS = 86_400_000;
const OPEN_FILE = 'last-ten-open.txt';
const LOCKED_FILE = 'last-ten-bank.enc';

export const nextUtcMidnight = (now: number): number => (Math.floor(now / DAY_MS) + 1) * DAY_MS;
export const lastTenToday = (now: number): number => lastTenNumber(dailyDateOf(now)) ?? 0;
/** The puzzle, when its day has come; a coming one and one that will never be both give null. */
export const playable = (bank: LastTenBank | null, no: number, now: number): LastTenDay | null =>
  (bank && no <= lastTenToday(now) ? bank.any(no) : null);

// Lines of "<no> <puzzle> <difficulty>", numbered from 1 without a gap.
export function parseBank(text: string): LastTenBank {
  const puzzles: LastTenPuzzle[] = text.trim().split('\n').map((line, i) => {
    const [no, packed] = line.split(' ');
    const puzzle = unpackLastTen(packed ?? '');
    if (Number(no) !== i + 1 || !puzzle) throw new Error(`line ${i + 1} is not puzzle ${i + 1}`);
    return puzzle;
  });
  return {
    size: puzzles.length,
    any: (no) => {
      const puzzle = Number.isInteger(no) ? puzzles[no - 1] : undefined;
      return puzzle ? { ...puzzle, no, date: lastTenDate(no), grade: lastTenGrade(no) } : null;
    }
  };
}

// Opens what packages/engine/tools/last-ten-bank.ts locked: 12 bytes of nonce, 16 of tag, then the text. Throws on a wrong key.
export function unlockBank(file: Buffer, key: Buffer): string {
  const decipher = createDecipheriv('aes-256-gcm', key, file.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(file.subarray(12, 28));
  return Buffer.concat([decipher.update(file.subarray(28)), decipher.final()]).toString('utf8');
}

function puzzleDir(env: NodeJS.ProcessEnv): string | undefined {
  if (env.LAST_TEN_DIR) return env.LAST_TEN_DIR;
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 9; i += 1) {
    const candidate = path.join(dir, 'packages', 'engine', 'puzzles');
    if (existsSync(path.join(candidate, OPEN_FILE)) || existsSync(path.join(candidate, LOCKED_FILE))) return candidate;
    dir = path.dirname(dir);
  }
  return undefined;
}

// All puzzles with LAST_TEN_KEY; without it, or when it does not fit, the first weeks from the open file; without that, null.
// Reasons are fixed words: an error's own message is never logged, so the key cannot end up in one.
export function loadLastTenBank(env: NodeJS.ProcessEnv, log: Log): LastTenBank | null {
  const dir = puzzleDir(env);
  if (!dir) { log('warn', 'last_ten.off', { reason: 'no puzzle files' }); return null; }
  const keyText = env.LAST_TEN_KEY?.trim();
  const key = Buffer.from(keyText ?? '', 'base64url');
  let reason = keyText ? 'LAST_TEN_KEY is not 32 bytes in base64url' : 'LAST_TEN_KEY is not set';
  if (key.length === 32) {
    try {
      const bank = parseBank(unlockBank(readFileSync(path.join(dir, LOCKED_FILE)), key));
      log('info', 'last_ten.ready', { puzzles: bank.size, until: lastTenDate(bank.size) });
      return bank;
    } catch {
      reason = existsSync(path.join(dir, LOCKED_FILE)) ? 'LAST_TEN_KEY does not open the puzzle bank' : 'the locked puzzle bank is missing';
    }
  }
  try {
    const bank = parseBank(readFileSync(path.join(dir, OPEN_FILE), 'utf8'));
    log('warn', 'last_ten.first_weeks_only', { reason, puzzles: bank.size, until: lastTenDate(bank.size) });
    return bank;
  } catch {
    log('warn', 'last_ten.off', { reason: `${reason}; the open puzzle file is missing or unreadable` });
    return null;
  }
}
