import { dailyDateOf, lastTenDate, lastTenGrade, lastTenNumber, unpackLastTen, type LastTenDay } from '@upndown/shared-types';

const DAY_MS = 86_400_000;
export const todayNo = (now: number): number => lastTenNumber(dailyDateOf(now)) ?? 0;
export const endOf = (no: number): number => Date.parse(`${lastTenDate(no)}T00:00:00Z`) + DAY_MS;

// Every puzzle, the coming ones included, lives only in this server file. `playable` is the only way out, and it knows nothing
// past today.
export interface Bank { size: number; playable: (no: number, now: number) => LastTenDay | null }

export function openBank(lines: readonly string[]): Bank {
  return {
    size: lines.length,
    playable(no, now) {
      if (!Number.isInteger(no) || no < 1 || no > todayNo(now)) return null;
      const puzzle = unpackLastTen(lines[no - 1] ?? '');
      return puzzle && { ...puzzle, no, date: lastTenDate(no), grade: lastTenGrade(no) };
    }
  };
}
