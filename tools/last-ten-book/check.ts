// Reads the finished book back from its PDF and checks it: npx tsx tools/last-ten-book/check.ts <last-ten-interior.pdf>
// It shares no code with make.ts, the engine or the puzzle format on purpose. The rules, the search and the reading of the
// page are all its own, so a mistake there cannot hide here. Needs pdftotext (poppler).
import { execFileSync } from 'node:child_process';

interface Word { x: number; y: number; h: number; text: string }
const file = process.argv[2];
if (!file) throw new Error('Usage: check.ts <last-ten-interior.pdf>');
const xml = execFileSync('pdftotext', ['-bbox', file, '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
const pages = xml.split('<page ').slice(1).map((page) => [...page.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)]
  .map((m): Word => ({ x: (Number(m[1]) + Number(m[3])) / 2, y: (Number(m[2]) + Number(m[4])) / 2, h: Number(m[4]) - Number(m[2]), text: m[5]! })));
const problems: string[] = [];
const must = (ok: boolean, what: string): void => { if (!ok) problems.push(what); };
const isNumber = (w: Word): boolean => /^\d+$/.test(w.text);
// Words in groups: a new group wherever the next word is further than `gap` from the last.
function groups(words: readonly Word[], by: 'x' | 'y', gap: number): Word[][] {
  const out: Word[][] = [];
  for (const w of [...words].sort((a, b) => a[by] - b[by])) {
    const last = out.at(-1);
    if (last && w[by] - last.at(-1)![by] <= gap) last.push(w); else out.push([w]);
  }
  return out;
}

// Puzzles: "Time" is printed once in each. Its number is the biggest thing left of the stacks; a stack is one column, and its
// front card is the lowest and biggest. The two piles are below, Up first.
interface Puzzle { up: number; down: number; stacks: number[][]; page: number; answersOn: number }
const puzzles = new Map<number, Puzzle>();
pages.forEach((words, p) => {
  let from = 0;
  for (const time of words.filter((w) => w.text === 'Time').sort((a, b) => a.y - b.y)) {
    const all = words.filter((w) => isNumber(w) && w.y > from && w.y < time.y + 90);
    const left = Math.min(...words.map((w) => w.x));
    const side = all.filter((w) => w.x < left + 60);
    const [no, up, down] = [...side].sort((a, b) => a.y - b.y).map((w) => Number(w.text));
    const stacks = groups(all.filter((w) => !side.includes(w)), 'x', 20).map((column) => {
      const cards = column.sort((a, b) => b.y - a.y);
      must(cards.slice(1).every((c) => c.h < cards[0]!.h * 0.6), `Page ${p + 1}: the front card does not stand out`);
      return cards.map((c) => Number(c.text));
    });
    must(side.length === 3 && stacks.map((s) => s.length).join() === '4,3,3', `Page ${p + 1}: not ten cards and two piles`);
    must(!puzzles.has(no!), `Puzzle ${no} is there twice`);
    const foot = /Answers on pages? (\d+)(?: and (\d+))?/.exec(words.map((w) => w.text).join(' '));
    puzzles.set(no!, { up: up!, down: down!, stacks, page: p + 1, answersOn: Number((from > 0 && foot?.[2]) || foot?.[1]) });
    from = time.y + 90;
  }
});

// Answers: two columns of rows, each with the puzzle's number and the Up line, then the Down line.
const answers = new Map<number, { runs: number[][]; page: number }>();
pages.forEach((words, p) => {
  if (!/Answers \d+ to \d+/.test(words.map((w) => w.text).join(' '))) return;
  const foot = Math.max(...words.map((w) => w.y));
  const rows = groups(words.filter((w) => isNumber(w) && w.y < foot - 12 && w.h < 14), 'y', 3);
  const middle = (Math.min(...rows.flat().map((w) => w.x)) + Math.max(...rows.flat().map((w) => w.x))) / 2;
  for (const half of [(w: Word): boolean => w.x < middle, (w: Word): boolean => w.x >= middle]) {
    const lines = rows.map((row) => row.filter(half).sort((a, b) => a.x - b.x)).filter((row) => row.length > 0);
    const edge = Math.min(...lines.flat().map((w) => w.x));
    let runs: number[][] = [];
    for (const line of lines) {
      const cards = line.filter((w) => w.x > edge + 20).map((w) => Number(w.text));
      const no = line.find((w) => w.x <= edge + 20);
      if (no) {
        runs = [cards];
        must(!answers.has(Number(no.text)), `Answer ${no.text} is there twice`);
        answers.set(Number(no.text), { runs, page: p + 1 });
      } else runs.push(cards);
    }
  }
});

const mayFollow = (goingUp: boolean, top: number, next: number): boolean => (goingUp ? next > top || top - next === 10 : next < top || next - top === 10);
// Every way of clearing the stacks, as the two finished runs written out. Playing order between the piles is lost in writing.
function everyAnswer(up: number[], down: number[], stacks: number[][], into: Set<string>, seen: Set<string>): Set<string> {
  const here = `${up}/${down}`;
  if (seen.has(here)) return into;
  seen.add(here);
  if (stacks.every((s) => s.length === 0)) into.add(here);
  stacks.forEach(([card, ...rest], i) => {
    if (card === undefined) return;
    const left = stacks.map((s, j) => (i === j ? rest : s));
    if (mayFollow(true, up.at(-1)!, card)) everyAnswer([...up, card], down, left, into, seen);
    if (mayFollow(false, down.at(-1)!, card)) everyAnswer(up, [...down, card], left, into, seen);
  });
  return into;
}
let tens = 0;
for (const [no, p] of puzzles) {
  const cards = [p.up, p.down, ...p.stacks.flat()];
  must(new Set(cards).size === 12 && cards.every((c) => c >= 2 && c <= 99), `Puzzle ${no}: cards out of range or repeated`);
  const printed = answers.get(no);
  const all = everyAnswer([p.up], [p.down], p.stacks, new Set(), new Set());
  must(all.size === 1, `Puzzle ${no} has ${all.size} answers`);
  must(printed !== undefined && printed.runs.length === 2 && all.has(printed.runs.join('/')), `Puzzle ${no}: the printed answer is not the answer`);
  must(printed?.page === p.answersOn, `Puzzle ${no} says page ${p.answersOn}, its answer is on ${printed?.page}`);
  tens += printed?.runs.reduce((n, run, r) => n + run.filter((c, i) => i > 0 && c - run[i - 1]! === (r === 0 ? -10 : 10)).length, 0) ?? 0;
}
const nos = [...puzzles.keys()];
must(nos.length > 0 && nos.every((no, i) => no === i + 1), 'Puzzles are not numbered 1, 2, 3...');
must([...answers.keys()].sort((a, b) => a - b).join() === nos.join(), 'Puzzles and answers do not match up');
must(pages.length % 2 === 0, 'Odd number of pages');
if (problems.length > 0) throw new Error(`${problems.length} problems:\n${problems.join('\n')}`);
console.log(`${puzzles.size} puzzles read from ${pages.length} pages: each has one answer and it is the one printed (${tens} backward 10s).`);
