// Finds good UpNDown Daily puzzles: npx tsx tools/last-ten-find.ts <seconds> <out file>. Run one per processor. The search is not
// seeded on purpose: anyone could otherwise run it again and read the coming years' puzzles.
import { randomInt } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { LAST_TEN_CARDS, packLastTen, unpackLastTen, type LastTenPuzzle } from '@upndown/shared-types';
import { countLastTenAnswers, measureLastTen, type LastTenMeasure } from '../src/index.js';

const value = (): number => randomInt(2, 100);
// Up top, Down top, then the ten cards. Null when two cards are the same.
const puzzleOf = (n: readonly number[]): LastTenPuzzle | null => unpackLastTen(n.join('.'));
function changed(n: readonly number[]): number[] {
  const out = [...n];
  const at = randomInt(n.length);
  if (at >= 2 && randomInt(3) === 0) {
    const other = 2 + randomInt(LAST_TEN_CARDS);
    [out[at], out[other]] = [out[other]!, out[at]!];
  } else if (randomInt(3) === 0) {
    // A backward 10 away from some other card.
    const partner = out[randomInt(n.length)]! + (randomInt(2) ? 10 : -10);
    if (partner >= 2 && partner <= 99) out[at] = partner;
  } else out[at] = value();
  return out;
}

// How satisfying. The game is won by judging what each play leaves you, and everything needed is in view: the closest
// play is right in most positions, a wrong play shows itself within a few more, and the closest first play may be wrong only
// when that is quick to see. Somewhere thought must beat taking the closest card every time, and backward 10s must matter. Null: not good enough.
export function appeal(m: LastTenMeasure): number | null {
  const ups = m.answer.filter((p) => p.pile === 'up').length;
  if (Math.min(ups, LAST_TEN_CARDS - ups) < 3 || m.tens < 2) return null;
  if (m.openingLookAhead > 2 || m.trapShare > 0.3 || m.lookAhead > MAX_LOOK_AHEAD || m.careful < 0.02) return null;
  if (m.obvious === 1 || m.thought === 0) return null;
  return Math.min(4, m.tens) * 0.5 + Math.min(0.6, m.thought) * 2 - m.trapShare * 2;
}
const MAX_LOOK_AHEAD = 4;

const [seconds = '30', out = 'last-ten-found.jsonl'] = process.argv.slice(2);
const until = Date.now() + Number(seconds) * 1000;
const lines: string[] = [];
while (Date.now() < until) {
  let numbers: number[] = Array.from({ length: LAST_TEN_CARDS + 2 }, value);
  let answers = 400;
  let best: { puzzle: LastTenPuzzle; m: LastTenMeasure; appeal: number } | null = null;
  for (let step = 0; step < 400; step += 1) {
    const tried = step === 0 ? numbers : changed(numbers);
    const puzzle = puzzleOf(tried);
    if (!puzzle) continue;
    const n = countLastTenAnswers(puzzle, answers + 1);
    if (n === 0 || n > answers) continue;
    numbers = tried;
    answers = n;
    if (n > 1) continue;
    const m = measureLastTen(puzzle)!;
    const a = appeal(m);
    if (a !== null && (!best || a > best.appeal)) best = { puzzle, m, appeal: a };
  }
  if (best) lines.push(JSON.stringify({ puzzle: packLastTen(best.puzzle), appeal: best.appeal, ...best.m }));
}
writeFileSync(out, `${lines.join('\n')}\n`);
console.log(`${lines.length} puzzles in ${out}`);
