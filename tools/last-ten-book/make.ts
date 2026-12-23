// Makes the printable UpNDown Daily book from puzzles the daily never uses:
//   npx tsx tools/last-ten-book/make.ts <spare file> --count 200 --out <dir>
// The spare file (last-ten-bank.ts --spare) has a packed puzzle and its difficulty on each line. Writes last-ten-interior.pdf
// (6 by 9 inches, black only), last-ten-cover.pdf (front, with bleed) and last-ten-cover.png (front, cut size, 300 dpi).
// Then check.ts reads the finished PDF back. The book is full of answers and this repository is public: keep <dir> out of it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { unpackLastTen } from '../../packages/shared-types/src/last-ten.js';
import { countLastTenAnswers, solveLastTen } from '../../packages/engine/src/last-ten.js';
import { measureLastTen } from '../../packages/engine/src/last-ten-grade.js';
import { coverHtml, EXAMPLE, interiorHtml, type BookPuzzle } from './pages.js';

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
const count = Number(flag('--count') ?? 200);
const outFlag = flag('--out');
const spareFile = args[0];
if (!spareFile || !outFlag || !Number.isInteger(count) || count < 5) throw new Error('Usage: make.ts <spare file> --count 200 --out <dir>');
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(outFlag);
if (`${out}${sep}`.startsWith(resolve(here, '../..') + sep)) throw new Error('--out must be outside the repository: it is public');

// Puzzles that always playing the closest card solves are left out: the book says there are none.
const spare = [...new Map(readFileSync(spareFile, 'utf8').trim().split('\n').map((line) => {
  const [packed = '', difficulty = ''] = line.trim().split(/\s+/);
  const puzzle = unpackLastTen(packed);
  if (!puzzle || !Number.isFinite(Number(difficulty || NaN))) throw new Error(`Not a puzzle and its difficulty: ${line}`);
  return [packed, { puzzle, difficulty: Number(difficulty) }] as const;
})).values()].filter(({ puzzle }) => measureLastTen(puzzle)?.obvious === 0).sort((a, b) => a.difficulty - b.difficulty);
if (spare.length < count) throw new Error(`Only ${spare.length} usable puzzles, ${count} needed`);

const book: BookPuzzle[] = Array.from({ length: count }, (_, i) => {
  const { puzzle } = spare[Math.round((i * (spare.length - 1)) / (count - 1))]!;
  if (countLastTenAnswers(puzzle) !== 1) throw new Error(`Not exactly one answer: ${JSON.stringify(puzzle)}`);
  return { puzzle, answer: solveLastTen(puzzle)!, grade: 1 + Math.floor((i * 5) / count) };
});
// The example's words are written for this answer.
const exampleAnswer = solveLastTen(EXAMPLE)!;
if (countLastTenAnswers(EXAMPLE) !== 1 || exampleAnswer.map((p) => p.card).join() !== '28,20,54,44,34,37') throw new Error('The example has changed');

mkdirSync(out, { recursive: true });
const fontDir = pathToFileURL(resolve(here, 'fonts')).href;
const { html, pages } = interiorHtml(book, exampleAnswer, fontDir, new Date().getFullYear());
// CHROME_PATH: a browser to use instead of the one this Playwright would download.
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
try {
  // 1800 by 2700 pixels at the size the cover is cut to.
  const page = await browser.newPage({ viewport: { width: 600, height: 888 }, deviceScaleFactor: 3.125 });
  const open = async (name: string, text: string): Promise<void> => {
    const file = resolve(out, name);
    writeFileSync(file, text);
    await page.goto(pathToFileURL(file).href);
    if (!(await page.evaluate(async () => { await document.fonts.ready; return [600, 800].every((w) => document.fonts.check(`${w} 20px Outfit`)); }))) throw new Error('Outfit did not load');
  };
  await open('interior.html', html);
  const spilled = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.page')].flatMap((el, i) => {
    const floor = el.getBoundingClientRect().bottom - 0.66 * 96; // the page number is below this
    return [...el.children].some((c) => c.tagName !== 'FOOTER' && c.getBoundingClientRect().bottom > floor) || el.scrollWidth > el.clientWidth ? [i + 1] : [];
  }));
  if (spilled.length > 0) throw new Error(`Too much on page ${spilled.join(', ')}`);
  await page.pdf({ path: resolve(out, 'last-ten-interior.pdf'), preferCSSPageSize: true, printBackground: true, tagged: false });
  await open('cover.html', coverHtml(book, fontDir));
  await page.pdf({ path: resolve(out, 'last-ten-cover.pdf'), preferCSSPageSize: true, printBackground: true, tagged: false });
  await page.screenshot({ path: resolve(out, 'last-ten-cover.png'), clip: { x: 12, y: 12, width: 576, height: 864 } });
} finally {
  await browser.close();
}
console.log(`${count} puzzles, ${pages} pages, in ${out}`);
