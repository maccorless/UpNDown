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

test('@smoke Last Ten: open a shared result, solve today\'s puzzle, come back to it solved', async ({ page, request }) => {
  const { today } = await (await request.get('/api/last-ten/today')).json() as { today: { no: number; puzzle: string } };
  await page.goto(`/last-ten/r/${today.no}-600-0010000000-0`);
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
});
