import { context, getShareData, requestExpandedMode } from '@devvit/web/client';
import { lastTenClock, lastTenVerdict, unpackLastTen, unpackLastTenResult } from '@upndown/shared-types/last-ten';
import type { ResultsReply, TodayReply } from '../shared/api.js';
import { GRADES } from './words.js';

// The post as it stands in the feed. Small on purpose: no React, one button.
const at = (id: string): HTMLElement => document.getElementById(id)!;
const add = (parent: Element, name: string, words = ''): HTMLElement => {
  const el = document.createElement('div');
  el.className = name;
  el.textContent = words;
  parent.append(el);
  return el;
};

function draw(no: number, grade: number, packed: string): void {
  const puzzle = unpackLastTen(packed);
  if (!puzzle) return;
  at('which').textContent = `No. ${no} · ${GRADES[grade] ?? ''}`;
  const board = at('board');
  board.replaceChildren();
  const piles = add(board, 'piles');
  for (const [name, top] of [['Up', puzzle.up], ['Down', puzzle.down]] as const) {
    const pile = add(piles, 'pile', name);
    add(pile, 'card', String(top));
  }
  const stacks = add(board, 'stacks');
  for (const cards of puzzle.stacks) {
    const stack = add(stacks, 'stack');
    for (const card of cards.slice(1).reverse()) add(stack, 'back', String(card));
    add(stack, 'card', String(cards[0]));
  }
}

const data = context?.postData;
const drawn = typeof data?.n === 'number' && typeof data.p === 'string' && typeof data.g === 'number';
if (drawn) draw(data.n as number, data.g as number, data.p as string);

const friend = unpackLastTenResult(getShareData() ?? '');
if (friend) at('line').textContent = `A friend solved ${friend.no === data?.n ? 'this' : `No. ${friend.no}`} in ${lastTenClock(friend.seconds)}.`;

at('play').addEventListener('click', (event) => requestExpandedMode(event, 'game', { title: 'UpNDown Daily' }));

async function fill(): Promise<void> {
  if (!drawn) {
    const today = await (await fetch('/api/today')).json() as TodayReply;
    draw(today.no, today.grade, today.puzzle);
  }
  const { solved, mine } = await (await fetch('/api/results')).json() as ResultsReply;
  if (solved > 0) at('solved').textContent = `${solved.toLocaleString('en')} solved it`;
  const result = unpackLastTenResult(mine ?? '');
  if (result) {
    at('line').textContent = `You: ${lastTenClock(result.seconds)}. ${lastTenVerdict(result)}.`;
    at('play').textContent = 'See results';
  }
}
const refill = (): void => { fill().catch(() => { /* The button works without it. */ }); };
refill();
// Back from the game, this may be a solved puzzle.
addEventListener('focus', refill);
