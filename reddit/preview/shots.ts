import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startPreview } from './serve.js';

// Plays the built app in Chromium at Reddit's sizes and takes pictures: npx tsx preview/shots.ts (needs Playwright, which is not
// one of this folder's packages; the main project has it). CHROMIUM may name the browser to use.
const { chromium } = createRequire(import.meta.url)('playwright') as any;
const out = fileURLToPath(new URL('./shots/', import.meta.url));
mkdirSync(out, { recursive: true });
const { fake, answer, today, close } = await startPreview(4601);
const base = 'http://localhost:4601';
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const problems: string[] = [];
const open = async (path: string, width: number, height: number, touch = true): Promise<any> => {
  const page = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: touch })).newPage();
  page.on('pageerror', (e: Error) => problems.push(`${path}: ${e.message}`));
  page.on('request', (r: any) => { if (!r.url().startsWith(base)) problems.push(`${path} asked for ${r.url()}`); });
  page.on('console', (m: any) => { if (m.type() === 'error' && !/404/.test(m.text())) problems.push(`${path}: ${m.text()}`); });
  await page.goto(base + path);
  await page.waitForTimeout(500);
  return page;
};
const shot = (page: any, name: string, fullPage = false): Promise<void> => page.screenshot({ path: `${out}${name}.png`, fullPage });

for (const [width, name] of [[288, 'narrow'], [343, 'phone-small'], [390, 'phone'], [756, 'desktop']] as const) {
  const page = await open('/?as=new', width, 320);
  const over = await page.evaluate(() => [...document.querySelectorAll('#splash *')].filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > innerHeight + 0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.left < -0.5; }).map((e) => e.className || e.id));
  if (over.length > 0) problems.push(`splash at ${width}: outside the frame: ${over.join(', ')}`);
  await shot(page, `splash-${name}`);
}
await shot(await open(`/?as=new&friend=${today}-83-0010000000-0`, 390, 320), 'splash-friend');

const page = await open('/?as=ann', 390, 720);
await page.click('#play');
await page.waitForSelector('[data-testid=lt-start]');
await shot(page, 'game-start');
await page.click('[data-testid=lt-start]');
console.log('Answer:', answer.map((p) => `${p.card} ${p.pile}`).join(', '));
page.setDefaultTimeout(8000);
for (const [i, { card, pile }] of answer.entries()) {
  await page.click(`.lt-front:text-is("${card}")`);
  await page.click(`.lt-${pile}`);
  if (i === 3) {
    await shot(page, 'game-playing');
    // Left and opened again: the game must carry on from here.
    await page.waitForTimeout(300);
    await page.reload();
    if (!/Carry on/.test(await page.innerText('[data-testid=lt-start]'))) problems.push('an unfinished game was not kept');
    await page.click('[data-testid=lt-start]');
  }
}
await page.waitForSelector('.rd-times');
await shot(page, 'game-done', true);
await page.click('.rd-second');
await page.waitForFunction(() => /in the comments/.test(document.querySelector('.rd-said')!.textContent!));
await page.click('[data-testid=lt-share]');
await page.waitForTimeout(300);
const share = await page.evaluate(() => (globalThis as any).asked.at(-1).share);
console.log('Shared:', share, '\nCommented:', fake.comments.at(-1));
if (/upndown\.cloud/i.test(await page.content())) problems.push('the game mentions the site');
await shot(await open('/?as=ann', 390, 320), 'splash-done');
await page.reload();
await page.waitForSelector('.rd-times');
await shot(page, 'game-again', true);

const out1 = await open('/game.html', 360, 640);
await out1.click('[data-testid=lt-start]');
for (const { card, pile } of answer) { await out1.click(`.lt-front:text-is("${card}")`); await out1.click(`.lt-${pile}`); }
await out1.waitForSelector('.rd-times');
await shot(out1, 'game-logged-out', true);
if (today > 1) {
  const old = await open(`/game.html?as=ann&no=${today - 1}`, 390, 720);
  await old.click('[data-testid=lt-start]');
  await shot(old, 'game-older-post');
}
await shot(await open('/picture.png', 1200, 630, false), 'share-picture');
const wide = await open('/game.html?as=wide', 1000, 700, false);
await wide.click('[data-testid=lt-start]');
await shot(wide, 'game-desktop');
console.log('Totals:', Object.fromEntries(fake.hashes.get(`totals:${today}`)!));
await browser.close();
close();
if (problems.length > 0) { console.error(problems); process.exit(1); }
console.log('No problems.');
