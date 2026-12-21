import { expect, test } from '@playwright/test';

// The guided first game, played start to finish by doing what the coach suggests each time.
test('the guided first game is won by following the coach', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId('guided-start').click();
  const coach = page.getByTestId('guided-coach');
  await expect(coach).toHaveAttribute('data-topic', 'start');

  for (let step = 0; step < 60; step += 1) {
    if ((await coach.getAttribute('data-topic')) === 'won') break;
    const move = page.getByTestId('guided-move');
    const cardId = await move.getAttribute('data-card-id');
    const pileId = await move.getAttribute('data-pile-id');
    expect(cardId).toBeTruthy();
    const before = await move.textContent();
    await page.getByTestId(`hand-card-${cardId}`).dispatchEvent('click');
    await page.getByTestId(`pile-${pileId}`).dispatchEvent('click');
    // The coach moves on to the next suggestion (or the win).
    await expect.poll(async () => (await coach.getAttribute('data-topic')) === 'won' || (await move.textContent()) !== before || (await move.getAttribute('data-card-id')) !== cardId).toBe(true);
  }

  await expect(coach).toHaveAttribute('data-topic', 'won');
  await expect(page.getByTestId('phase-splash')).toBeVisible();

  // The offer is made once: back on the landing screen it is gone.
  await page.goto('/');
  await expect(page.getByTestId('mode-solitaire')).toBeVisible();
  await expect(page.getByTestId('guided-offer')).toHaveCount(0);
});
