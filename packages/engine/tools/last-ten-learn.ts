// Tests the predicted difficulty of the daily puzzles against how hard they proved, and says what would predict it better.
//   curl -H "Authorization: Bearer $LAST_TEN_STATS_KEY" https://<site>/api/last-ten/grading > grading.json
//   npx tsx tools/last-ten-learn.ts grading.json
// The numbers to use live in measureLastTen (src/last-ten-grade.ts). After changing them, make a bank again and replace only
// puzzles whose day is well ahead.
import { readFileSync } from 'node:fs';
import { unpackLastTen } from '@upndown/shared-types';
import { measureLastTen, rankAgreement } from '../src/index.js';

interface Row { no: number; puzzle: string; grade: number; started: number; solved: number; measured: number | null; medianSeconds: number | null }
const LEAST_SOLVES = 20;
const LEAST_PUZZLES = 30;

const file = process.argv[2];
if (!file) throw new Error('Usage: last-ten-learn.ts <grading.json>');
const { puzzles } = JSON.parse(readFileSync(file, 'utf8')) as { puzzles: Row[] };
const rows = puzzles.filter((p) => p.measured !== null && p.solved >= LEAST_SOLVES);
console.log(`${rows.length} of ${puzzles.length} puzzles have ${LEAST_SOLVES} solves or more. ${rows.length < LEAST_PUZZLES ? `Too few to go by: wait for ${LEAST_PUZZLES}.` : ''}`);
if (rows.length < 3) process.exit(0);

const hard = rows.map((p) => p.measured!);
const measures = rows.map((p) => measureLastTen(unpackLastTen(p.puzzle)!)!);
const NAMES = ['difficulty', 'meanLookAhead', 'lookAhead', 'thought', 'trapShare', 'falseTens', 'tens', 'openingLookAhead', 'obvious', 'quick', 'careful'] as const;
console.log('\nAgreement with how hard they proved (1: the same order, 0: none, -1: the opposite)');
for (const name of NAMES) console.log(`  ${rankAgreement(measures.map((m) => m[name]), hard).toFixed(2).padStart(5)}  ${name}${name === 'difficulty' ? ', the prediction in use' : ''}`);

console.log('\nBy grade: puzzles, median of the median times');
for (let grade = 1; grade <= 5; grade += 1) {
  const times = rows.filter((p) => p.grade === grade).map((p) => p.medianSeconds!).sort((a, b) => a - b);
  if (times.length > 0) console.log(`  ${grade}: ${times.length}, ${Math.round(times[times.length >> 1]!)} s`);
}
