import { expect, test } from '@playwright/test';

// These servers have no sign-in, so the page is told what the live site would answer.
for (const [screen, width, where] of [['a computer', 1280, '.profile-trigger'], ['a phone', 390, '.signed-in-line']] as const) {
  test(`@smoke a signed-in player sees who is signed in at every stage, on ${screen}`, async ({ page }, { project }) => {
    // It sets its own width, so once is enough; and all the tests together may create only 10 games in 10 minutes.
    test.skip(project.name !== 'desktop-chromium');
    await page.setViewportSize({ width, height: 800 });
    await page.route('**/api/auth/config', (route) => route.fulfill({ json: { enabled: true, providers: ['google'], storage: 'ok' } }));
    await page.route('**/api/me', (route) => route.fulfill({ json: { userId: 'u1', playerName: 'Warren Harrison', nameConfirmed: true, settings: null } }));
    const says = async (): Promise<void> => {
      await expect(page.locator(where)).toHaveText('Signed in as Warren H');
      await expect(page.locator(where)).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    };
    await page.goto('/');
    await says();
    await page.getByTestId('mode-solitaire').click();
    await page.getByTestId('start-solitaire').click();
    await expect(page.locator('[data-testid^="hand-card-"]').first()).toBeVisible();
    await says();
    await page.goto('/');
    await page.getByTestId('mode-multiplayer').click();
    await page.getByTestId('flow-host').click();
    await page.getByTestId('add-robot').click();
    await expect(page.locator('.players-list')).toContainText('[Robot]');
    await says();
    await page.getByTestId('start-game').click();
    await expect(page.locator('[data-testid^="hand-card-"]').first()).toBeVisible();
    await says();
  });
}
