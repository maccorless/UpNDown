import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// The day's puzzle has one answer, found here by trying everything; the page must accept it and offer to share it.
type Play = [card: number, pile: 'Up' | 'Down'];
function solve(packed: string): Play[] {
  const [up, down, ...c] = packed.split('.').map(Number) as [number, number, ...number[]];
  const go = (u: number, d: number, stacks: number[][]): Play[] | null => {
    if (stacks.every((s) => s.length === 0)) return [];
    for (const [i, [card, ...rest]] of stacks.entries()) {
      if (card === undefined) continue;
      const next = stacks.map((s, j) => (j === i ? rest : s));
      if (card > u || card === u - 10) { const r = go(card, d, next); if (r) return [[card, 'Up'], ...r]; }
      if (card < d || card === d + 10) { const r = go(u, card, next); if (r) return [[card, 'Down'], ...r]; }
    }
    return null;
  };
  return go(up, down, [c.slice(0, 4), c.slice(4, 7), c.slice(7)])!;
}

test('@smoke UpNDown Daily: open a shared result, solve today\'s puzzle, come back to it solved', async ({ page, request }) => {
  const { today } = await (await request.get('/api/last-ten/today')).json() as { today: { no: number; date: string; puzzle: string } };
  await page.goto(`/daily/r/${today.no}-600-0010000000-0`);
  await expect(page.getByText(/Your friend solved today's card puzzle in 10:00/)).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByTestId('lt-start').click();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  for (const [card, pile] of solve(today.puzzle)) {
    await page.getByRole('button', { name: new RegExp(`^${card}(,|$)`) }).click();
    await page.getByRole('button', { name: new RegExp(`^${pile} pile`) }).click();
  }
  await expect(page.getByTestId('lt-done')).toContainText('Not one wrong turn');
  await expect(page.getByTestId('lt-done')).toContainText('You beat your friend');
  await expect(page.getByTestId('lt-share')).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.reload();
  await expect(page.getByTestId('lt-done')).toBeVisible();

  // Yesterday was missed: it opens from the calendar, and is kept there as solved later.
  const { puzzle } = await (await request.get(`/api/last-ten/${today.no - 1}`)).json() as { puzzle: { puzzle: string; date: string } };
  const yesterday = Number(puzzle.date.slice(8));
  if (yesterday > Number(today.date.slice(8))) await page.getByRole('button', { name: 'The month before' }).click();
  await page.getByRole('button', { name: new RegExp(`^${yesterday} .*missed`) }).click();
  await expect(page.getByText('A missed day fills your calendar.')).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByTestId('lt-start').click();
  for (const [card, pile] of solve(puzzle.puzzle)) {
    await page.getByRole('button', { name: new RegExp(`^${card}(,|$)`) }).click();
    await page.getByRole('button', { name: new RegExp(`^${pile} pile`) }).click();
  }
  await expect(page.getByRole('button', { name: new RegExp(`^${yesterday} .*solved later`) })).toBeVisible();
  await page.getByRole('button', { name: 'Back to today\'s puzzle' }).click();
  await expect(page.getByTestId('lt-done')).toBeVisible();
});

test('@smoke UpNDown Daily: a practice game first, and today\'s puzzle still untouched', async ({ page, request }) => {
  const { puzzle } = await (await request.get('/api/last-ten/1')).json() as { puzzle: { puzzle: string } };
  await page.goto('/daily');
  await page.getByTestId('lt-practice').click();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  for (const [card, pile] of solve(puzzle.puzzle)) {
    await page.getByRole('button', { name: new RegExp(`^${card}(,|$)`) }).click();
    await page.getByRole('button', { name: new RegExp(`^${pile} pile`) }).click();
  }
  await expect(page.getByTestId('lt-practised')).toBeVisible();
  const on = page.getByRole('button', { name: 'Go to today\'s puzzle' });
  await expect(on).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await on.click();
  await expect(page.getByTestId('lt-start')).toHaveText('Start');
  await expect(page.getByRole('timer')).toHaveText('0:00');
});
