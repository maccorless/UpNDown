// The UpNDown Daily book as HTML pages, 6 by 9 inches, black ink only. make.ts prints them.
import type { LastTenPuzzle } from '../../packages/shared-types/src/last-ten.js';
import { LAST_TEN_DOWN, LAST_TEN_INK, LAST_TEN_UP } from '../../packages/shared-types/src/last-ten-card.js';
import { afterLastTenPlay, type LastTenPile, type LastTenPlay } from '../../packages/engine/src/last-ten.js';
import { lastTenIsBackTen } from '../../packages/engine/src/last-ten.js';

export interface BookPuzzle { puzzle: LastTenPuzzle; answer: LastTenPlay[]; grade: number }

const GRADES = ['Gentle', 'Easy', 'Medium', 'Tricky', 'Hard'] as const;
const PUZZLES_A_PAGE = 2;
const FIRST_PUZZLE_PAGE = 7;
const ANSWERS_FIRST_PAGE = 32;
const ANSWERS_A_PAGE = 38;
const SITE = 'upndown.cloud/daily';
// QR code of https://upndown.cloud/daily, 29 rows of 29 modules, each row a number in base 36.
const QR = '8tcfpb 4iquyp 6h6r19 6heue5 6h8xul 4jagch 8tz2pr sz5s 6lmz5o 51sohd 2bxgls 1p6yka 5hh53g 2dg4fl 7qo0zw 3s8llu 3zvkss 8h4stx 6h7p78 4ryswi 4ntl9z 11tlr 8tdie4 4jfoy9 6h3zzr 6h0yi4 6h9t6m 4iwx2y 8ucs1o';

// Six cards, one answer (make.ts checks both), for "How to play".
export const EXAMPLE: LastTenPuzzle = { up: 45, down: 76, stacks: [[20, 54], [34, 37], [28, 44]] };
const EXAMPLE_REASONS = [
  '34 has to wait, and 28 has to go before 20. So 28 is first.',
  '44 is now showing, but neither pile can take it. 20 is lower than 28.',
  '54 is higher than 45. Nothing else fits anywhere.',
  'A backward 10: 44 is exactly 10 lower than 54.',
  'Another: 34 is exactly 10 lower than 44. This is what it was waiting for.',
  '37 is higher than 34. All six cards are played.'
];

const arrow = (pile: LastTenPile, fill = '#000'): string =>
  `<svg class="arrow" viewBox="-26 -27 52 54"><path${pile === 'up' ? '' : ' transform="rotate(180)"'} d="M0-26 L25 3 H10 V26 H-10 V3 H-25 Z" fill="${fill}"/></svg>`;
const start = (pile: LastTenPile, value: number): string => `<div class="start ${pile}">${arrow(pile, pile === 'up' ? '#000' : '#fff')}<b>${value}</b></div>`;
const stacks = (all: LastTenPuzzle['stacks']): string => `<div class="stacks">${all.map((stack) => `<div class="stack">${stack.length === 0 ? '<div class="gone"></div>' : [...stack].reverse()
  .map((value, i) => `<div class="${i === stack.length - 1 ? 'front' : 'behind'}">${value}</div>`).join('')}</div>`).join('')}</div>`;
const pips = (grade: number): string => `<div class="pips">${GRADES.map((_, i) => `<i${i < grade ? ' class="on"' : ''}></i>`).join('')}</div>`;

function puzzleBlock({ puzzle, grade }: BookPuzzle, no: number): string {
  const line = (pile: LastTenPile): string => `<div class="line">${start(pile, puzzle[pile])}${'<i></i>'.repeat(10)}</div>`;
  return `<section class="puzzle"><div class="top"><div class="about"><h2>${no}</h2>${pips(grade)}<p>${GRADES[grade - 1]}</p><p class="time">Time</p></div>${stacks(puzzle.stacks)}</div>${line('up')}${line('down')}</section>`;
}

// One pile's run: its first card, then the cards played there; a backward 10 is boxed.
function run(pile: LastTenPile, first: number, answer: readonly LastTenPlay[]): string {
  let top = first;
  const cards = answer.filter((p) => p.pile === pile).map(({ card }) => {
    const back = lastTenIsBackTen(pile, top, card);
    top = card;
    return back ? `<b class="ten">${card}</b>` : `<b>${card}</b>`;
  });
  return `<div class="run">${arrow(pile)}<span>${first}</span>${cards.join('')}</div>`;
}
const answerRuns = (puzzle: LastTenPuzzle, answer: readonly LastTenPlay[]): string => `<div class="runs">${run('up', puzzle.up, answer)}${run('down', puzzle.down, answer)}</div>`;

const position = (at: LastTenPuzzle): string => `<div class="position"><div class="piles">${start('up', at.up)}${start('down', at.down)}</div>${stacks(at.stacks)}</div>`;
function exampleSteps(answer: readonly LastTenPlay[]): string {
  let at = EXAMPLE;
  return answer.map((play, i) => {
    at = afterLastTenPlay(at, play);
    return `<div class="step"><h3><span>${i + 1}</span>${play.card} goes ${play.pile === 'up' ? 'Up' : 'Down'}</h3>${position(at)}<p>${EXAMPLE_REASONS[i]}</p></div>`;
  }).join('');
}

const qr = (): string => {
  const rows = QR.split(' ').map((row) => parseInt(row, 36).toString(2).padStart(29, '0'));
  return `<svg class="qr" viewBox="0 0 29 29" shape-rendering="crispEdges">${rows.flatMap((row, y) => [...row].map((bit, x) => (bit === '1' ? `<rect x="${x}" y="${y}" width="1.02" height="1.02"/>` : ''))).join('')}</svg>`;
};

const chunks = <T>(all: readonly T[], size: (chunk: number) => number): T[][] => {
  const out: T[][] = [];
  for (let at = 0; at < all.length; at += out.at(-1)!.length) out.push(all.slice(at, at + size(out.length)));
  return out;
};

const fonts = (dir: string): string => [400, 600, 800].map((w) => `@font-face{font-family:Outfit;font-weight:${w};src:url("${dir}/outfit-latin-${w}-normal.woff2") format("woff2")}`).join('');

const CSS = `
@page{size:6in 9in;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
body{font:400 10.5pt/1.45 Outfit;color:#000;-webkit-print-color-adjust:exact}
.page{position:relative;width:6in;height:9in;overflow:hidden;break-after:page;padding:.58in .45in .8in .8in}
.page.left{padding-left:.45in;padding-right:.8in}
.page:last-child{break-after:auto}
footer{position:absolute;left:.8in;right:.45in;bottom:.45in;display:flex;flex-direction:row-reverse;justify-content:space-between;align-items:baseline;font-size:8pt;line-height:1}
.left footer{left:.45in;right:.8in;flex-direction:row}
footer b{font-size:10pt;font-weight:600}
h1{font-size:26pt;font-weight:800;line-height:1.05;letter-spacing:-.02em;margin-bottom:12pt}
h3{font-size:12pt;font-weight:800;line-height:1.2}
.lead{font-size:12.5pt;line-height:1.4;margin-bottom:14pt}
.arrow{display:block;width:12pt;height:12.5pt}

.start{display:flex;align-items:center;justify-content:center;gap:4pt;width:50pt;height:36pt;border:1.75pt solid #000;border-radius:5pt}
.start b{font-size:18pt;font-weight:800;line-height:1}
.start.down{background:#000;color:#fff}
.stacks{display:flex;justify-content:space-between;align-items:flex-end}
.stack{width:66pt;text-align:center}
.behind{height:30pt;margin-bottom:-7pt;padding-top:3.5pt;border:.9pt solid #000;border-radius:7pt 7pt 0 0;background:#e6e6e6;font-size:13pt;font-weight:600;line-height:1.25}
.front{position:relative;height:70pt;border:2.5pt solid #000;border-radius:8pt;background:#fff;font-size:36pt;font-weight:800;line-height:64pt}

.puzzle{height:272pt}
.puzzle+.puzzle{border-top:.9pt solid #000;padding-top:18pt}
.top{display:flex;justify-content:space-between;height:142pt;margin-bottom:13pt}
.top .stacks{width:240pt}
.about{display:flex;flex-direction:column;width:84pt}
.about h2{font-size:32pt;font-weight:800;line-height:.8;letter-spacing:-.02em;margin-bottom:10pt}
.about p{font-size:9pt;line-height:1.2}
.pips{display:flex;gap:2.5pt;margin-bottom:4pt}
.pips i{width:8pt;height:11pt;border:.9pt solid #000;border-radius:2pt}
.pips .on{background:#000}
.time{margin-top:auto;width:62pt;padding-bottom:3pt;border-bottom:.75pt solid #000}
.line{display:flex;justify-content:space-between;margin-bottom:7pt}
.line>i{width:26pt;height:36pt;border:.75pt solid #777;border-radius:4pt}

.rule{display:flex;gap:12pt;padding:9pt 0;border-top:.75pt solid #000}
.rule>div:last-child{flex:1}
.rule .pic{display:flex;align-items:center;justify-content:center;gap:4pt;width:92pt;flex:none}
.mini{display:flex;align-items:center;justify-content:center;width:25pt;height:33pt;border:.9pt solid #000;border-radius:4pt;font-size:12pt;font-weight:600}
.mini.ten{border-width:2.25pt;font-weight:800}
.pic .stack{zoom:.62}

.example{display:flex;justify-content:center;margin:4pt 0 16pt}
.position{width:240pt}
.position .piles{display:flex;justify-content:center;gap:24pt;margin-bottom:12pt}
.think{margin-bottom:11pt}
.think h3{margin-bottom:2pt}
.steps{display:grid;grid-template-columns:1fr 1fr;gap:11pt 26pt}
.step h3{display:flex;align-items:center;gap:6pt;margin-bottom:8pt}
.step h3 span{display:flex;align-items:center;justify-content:center;width:17pt;height:17pt;border-radius:50%;background:#000;color:#fff;font-size:9.5pt}
.step .position{zoom:.52;height:142pt;display:flex;flex-direction:column}
.step .piles{margin-bottom:0}
.step .stacks{margin-top:auto;padding:0 6pt}
.gone{height:70pt;border:1.4pt dashed #777;border-radius:8pt}
.step p{margin-top:6pt;font-size:9pt;line-height:1.35;min-height:36pt}
.written{display:flex;align-items:center;gap:14pt;margin-top:12pt;padding-top:11pt;border-top:.75pt solid #000;font-size:9.5pt;line-height:1.35}
.written p{flex:1}
.written .runs{flex:none;width:112pt}

.answers{display:flex;justify-content:space-between}
.answers .column{width:158pt}
.answer{display:flex;height:28.6pt;padding-top:3.5pt;border-top:.5pt solid #777}
.answer h4{width:25pt;font-size:10pt;font-weight:800;line-height:11.5pt}
.run{display:flex;align-items:center;height:11.8pt;font-size:8.6pt;line-height:1}
.run .arrow{width:6.5pt;height:7pt;margin-right:3pt}
.run span,.run b{display:flex;align-items:center;justify-content:center;width:13pt;height:10.4pt;margin-right:1pt;font-weight:600}
.run span{font-weight:400;margin-right:3pt}
.run .ten{border:.8pt solid #000;border-radius:2.5pt}
.key{margin-bottom:12pt;font-size:9.5pt;line-height:1.4}
.key .run{display:inline-flex;vertical-align:-2pt}

.title{display:flex;flex-direction:column}
.title h1{font-size:64pt;line-height:.86;letter-spacing:-.02em;margin:1.1in 0 20pt}
.title p{font-size:15pt;line-height:1.4}
.title .stacks{width:240pt;margin-top:.7in}
.title .maker{margin-top:auto;font-size:12pt;font-weight:600}
.copyright{display:flex;flex-direction:column;justify-content:flex-end;gap:8pt;font-size:8.5pt}
.end{text-align:center}
.end h1{margin:1.3in 0 12pt}
.end .qr{display:block;width:1.35in;margin:26pt auto 12pt}
.end b{font-weight:600}
.notes h1{font-size:15pt}
.notes div{height:24pt;border-bottom:.5pt solid #777}
`;

const document_ = (title: string, css: string, body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>${css}</style></head><body>${body}</body></html>`;

export function interiorHtml(book: readonly BookPuzzle[], exampleAnswer: readonly LastTenPlay[], fontDir: string, year: number): { html: string; pages: number } {
  const count = book.length;
  const numbered = book.map((p, i) => ({ ...p, no: i + 1 }));
  const puzzlePages = chunks(numbered, () => PUZZLES_A_PAGE);
  const answerPages = chunks(numbered, (chunk) => (chunk === 0 ? ANSWERS_FIRST_PAGE : ANSWERS_A_PAGE));
  const answersFrom = FIRST_PUZZLE_PAGE + puzzlePages.length;
  const answerPageOf = (no: number): number => answersFrom + answerPages.findIndex((page) => page.some((p) => p.no === no));

  const pages: { body: string; name?: string; foot?: string }[] = [
    { name: 'title', body: `<h1>UpNDown<br>Daily</h1><p>${count} puzzles.<br>Ten cards, two piles, one answer.</p>${stacks([[7, 8, 9, 10], [4, 5, 6], [1, 2, 3]])}<p class="maker">UpNDown</p>` },
    { name: 'copyright', body: `<p>UpNDown Daily: ${count} puzzles</p><p>Copyright &copy; ${year} UpNDown. All rights reserved.</p><p>No part of this book may be copied or passed on without permission, except pages copied for your own use.</p><p>Every puzzle in this book was checked by computer and has exactly one answer. None of them is used in the daily puzzle at ${SITE}.</p><p>Set in Outfit, by The Outfit Project Authors, under the SIL Open Font License 1.1.</p>` },
    { body: `<h1>How to play</h1><p class="lead">Ten cards lie in three stacks. Move all ten onto two piles, one card at a time.</p>
<div class="rule"><div class="pic">${arrow('up')}<div class="mini">45</div><div class="mini">54</div></div><div><h3>The Up pile climbs</h3>Each card you put there must be higher than the last one.</div></div>
<div class="rule"><div class="pic">${arrow('down')}<div class="mini">76</div><div class="mini">28</div></div><div><h3>The Down pile falls</h3>Each card you put there must be lower than the last one.</div></div>
<div class="rule"><div class="pic">${arrow('up')}<div class="mini">54</div><div class="mini ten">44</div></div><div><h3>Except for a backward 10</h3>A card exactly 10 lower may go on the Up pile, and a card exactly 10 higher may go on the Down pile. Nothing else may go backward.</div></div>
<div class="rule"><div class="pic">${stacks([[34, 37, 61]])}</div><div><h3>Only front cards can be played</h3>The front card of a stack is the big one with the heavy edge. Play it, and the card above it comes to the front. Here 34 must go before 37, and 37 before 61.</div></div>
<div class="rule"><div class="pic"><div class="mini ten">10</div></div><div><h3>All ten must be played</h3>A pile can take any number of them. Working out how they divide is part of the puzzle.</div></div>
<div class="rule"><div class="pic"><div class="mini ten">1</div></div><div><h3>There is only one answer</h3>Only one way of putting the cards on the piles, each in its order, uses all ten.</div></div>` },
    { body: `<h1>A small example</h1><p>Six cards this time, two in each stack. Up shows 45 and Down shows 76. The front cards are 20, 34 and 28.</p><div style="height:14pt"></div><div class="example">${position(EXAMPLE)}</div>
<div class="think"><h3>Can any of them go Up?</h3>No. All three are lower than 45, and none is 35, the backward 10. The first card goes Down.</div>
<div class="think"><h3>Should it be 34?</h3>Look at 37, right behind it. With 34 on the Down pile, 37 is too high to follow, and Up is already past it. Up can only come back that far by backward 10s: 54, then 44, then 34. So 34 must be kept for the Up pile.</div>
<div class="think"><h3>So is it 20 or 28?</h3>If 20 goes Down first, 28 is too high to follow it, and Up never gets lower than 34. So 28 goes before 20.</div>
<p>That settles it. The rest is on the next page.</p>` },
    { body: `<h1>Step by step</h1><div class="steps">${exampleSteps(exampleAnswer)}</div><div class="written"><p>At the back of the book this answer looks like this. The first number is the card the pile starts with. A box marks a backward 10.</p>${answerRuns(EXAMPLE, exampleAnswer)}</div>` },
    { body: `<h1>Using this book</h1>
<div class="think"><h3>Write in it</h3>Each puzzle has a line for the Up pile and a line for the Down pile, starting with the card already there. Write each card in the next space and cross it off its stack. Use a pencil. Both lines have ten spaces so that they give nothing away; you will always have some left over.</div>
<div class="think"><h3>Gentle to hard</h3>The puzzles get harder as you go. The five small cards beside each one show how hard it should be. That is a computer&rsquo;s estimate, so expect a few surprises.</div>
<div style="height:8pt"></div><h1>When you are stuck</h1>
<div class="think"><h3>Find the card with nowhere to go</h3>Look for one that is too low for Up and too high for Down. Only a backward 10 can bring a pile back to it. Which card could that be?</div>
<div class="think"><h3>Look behind the front card</h3>Before you play a card, check what it uncovers, and whether that card will have somewhere to go.</div>
<div class="think"><h3>Do not trust the closest card</h3>Always playing the closest card fails on every puzzle in this book. Sometimes a long jump is right, and sometimes a tempting backward 10 is wrong.</div>
<div class="think"><h3>Use a little help</h3>The bottom of each page says where its answers are. Read just the first card of each line, then try again.</div>` },
    ...puzzlePages.map((two) => {
      const nos = two.map((p) => p.no);
      const at = [...new Set(nos.map(answerPageOf))];
      return { body: two.map((p) => puzzleBlock(p, p.no)).join(''), foot: `Answers on page${at.length > 1 ? 's' : ''} ${at.join(' and ')}` };
    }),
    ...answerPages.map((page, i) => {
      const half = Math.ceil(page.length / 2);
      const column = (some: typeof page): string => `<div class="column">${some.map((p) => `<div class="answer"><h4>${p.no}</h4>${answerRuns(p.puzzle, p.answer)}</div>`).join('')}</div>`;
      const head = i > 0 ? '' : `<h1>Answers</h1><p class="key">Each line starts with the card already on the pile. A box marks a backward 10. To play an answer through, take from either line whichever next card is at the front of its stack.</p>`;
      return { body: `${head}<div class="answers">${column(page.slice(0, half))}${column(page.slice(half))}</div>`, foot: `Answers ${page[0]!.no} to ${page.at(-1)!.no}` };
    }),
    { name: 'end', body: `<h1>One more tomorrow</h1><p>There is a new UpNDown Daily puzzle every day,<br>free to play, at</p>${qr()}<p><b>${SITE}</b></p>` }
  ];
  if (pages.length % 2 === 1) pages.splice(-1, 0, { name: 'notes', body: `<h1>Notes</h1>${'<div></div>'.repeat(20)}` });
  const body = pages.map(({ body: inner, name = '', foot = '' }, i) => {
    const bare = i < 2 || name === 'end';
    return `<div class="page ${i % 2 === 1 ? 'left' : ''} ${name}">${inner}${bare ? '' : `<footer><b>${i + 1}</b><span>${foot}</span></footer>`}</div>`;
  }).join('');
  return { html: document_(`UpNDown Daily: ${count} puzzles`, fonts(fontDir) + CSS, body), pages: pages.length };
}

// The front cover: 6 by 9 inches, with an eighth of an inch more on every side to be cut off.
export function coverHtml(book: readonly BookPuzzle[], fontDir: string): string {
  const { puzzle } = book[0]!;
  const half = (pile: LastTenPile): string => `<div class="half ${pile}">${pile === 'up' ? arrow(pile, '#fff') : ''}<div class="card">${puzzle[pile]}</div>${pile === 'down' ? arrow(pile, '#fff') : ''}</div>`;
  const css = `@page{size:6.25in 9.25in;margin:0}*{box-sizing:border-box;margin:0;padding:0}
body{position:relative;width:6.25in;height:9.25in;overflow:hidden;background:${LAST_TEN_INK};color:#fff;font:600 17pt/1.35 Outfit;-webkit-print-color-adjust:exact}
header{height:3.68in;padding:.62in .58in 0;background:#fff;color:${LAST_TEN_INK}}
h1{font-size:74pt;font-weight:800;line-height:.82;letter-spacing:-.015em}
.halves{display:flex;height:1.62in}.half{display:flex;flex:1;align-items:center;justify-content:center;gap:22pt}
.up{background:${LAST_TEN_UP}}.down{background:${LAST_TEN_DOWN}}.arrow{width:46pt;height:48pt}
.card,.front{background:#fff;color:${LAST_TEN_INK};border-radius:11pt;font-weight:800;text-align:center}
.card{width:72pt;height:86pt;font-size:44pt;line-height:86pt}
.stacks{display:flex;justify-content:space-between;align-items:flex-end;position:absolute;left:.85in;right:.85in;bottom:1.24in}
.stack{width:92pt;text-align:center}
.behind{height:42pt;margin-bottom:-13pt;padding-top:3pt;border:2pt solid ${LAST_TEN_INK};border-radius:11pt 11pt 0 0;background:#c9d3e6;color:${LAST_TEN_INK};font-size:18pt;font-weight:600;line-height:1.3}
.front{position:relative;height:84pt;font-size:46pt;line-height:84pt}
footer{position:absolute;left:.625in;right:.625in;bottom:.62in;display:flex;justify-content:space-between;font-size:15pt;line-height:1}`;
  return document_('UpNDown Daily: cover', fonts(fontDir) + css, `<header><h1>UpNDown<br>Daily</h1></header><div class="halves">${half('up')}${half('down')}</div>${stacks(puzzle.stacks)}<footer><span>${book.length} puzzles, one answer each</span><span>UpNDown</span></footer>`);
}
