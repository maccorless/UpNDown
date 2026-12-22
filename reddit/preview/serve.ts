import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { solveLastTen } from '@upndown/engine';
import { unpackLastTen } from '@upndown/shared-types';
import { createApp } from '../src/server/app.js';
import { openBank, todayNo } from '../src/server/bank.js';
import { boardPng } from '../src/server/picture.js';
import { addResult } from '../src/server/totals.js';
import { fakePorts } from '../test/fakes.js';
import { LAST_TEN_LINES } from '../generated/bank.js';

// The built app without Reddit: npm run build, npm run preview, then open http://localhost:4600/?as=ann (or without `as`, logged
// out; &no=1 for an older post; &friend=2-83-0000000000-0 as if a friend's link was opened). The server is the real one, on
// an in-memory stand-in for Reddit. What the app asks Reddit's own app to do (open the game, share, log in) shows in the console.
const dist = fileURLToPath(new URL('../dist/client/', import.meta.url));
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };

export async function startPreview(port: number, at = Date.now()) {
  const fake = fakePorts(at);
  const today = todayNo(at);
  const bank = openBank(LAST_TEN_LINES);
  const app = createApp(fake.ports, bank, () => 'data:,');
  await app({ method: 'POST', path: '/internal/cron/daily-post', body: '', context: { userId: undefined, postData: undefined, subredditName: 'LastTenGame' } });
  for (let i = 0; i < 240; i += 1) await addResult(fake.ports.redis, { no: today, seconds: 35 + ((i * 7919) % 420), wrong: Array.from({ length: 10 }, (_, s) => Number(s === 2 && i % 4 > 0)), nudges: 0 });

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url!, 'http://localhost');
      // The page's own address says who is playing; its requests carry it along.
      const from = new URL(req.headers.referer ?? url.href, 'http://localhost').searchParams;
      const no = Number(from.get('no') ?? today);
      const day = bank.playable(no, at);
      const as = from.get('as');
      const context = { userId: as ? `t2_${as}` as const : undefined, postData: day ? { n: no, p: LAST_TEN_LINES[no - 1]!, g: day.grade } : { n: no }, subredditName: 'LastTenGame' };
      if (url.pathname.startsWith('/api/')) {
        let body = '';
        for await (const part of req) body += String(part);
        const reply = await app({ method: req.method!, path: url.pathname, body, context });
        res.writeHead(reply.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply.json));
        return;
      }
      if (url.pathname === '/picture.png') { res.writeHead(200, { 'Content-Type': 'image/png' }).end(boardPng(day!)); return; }
      const file = url.pathname === '/' ? '/splash.html' : path.posix.normalize(url.pathname);
      let content: Buffer | string = readFileSync(path.join(dist, file));
      if (file.endsWith('.html')) {
        const entry = (name: string): string => `http://localhost:${port}/${name}.html${new URL(url).search}`;
        const devvit = {
          context: { ...context, postId: 't3_post1' }, entrypoints: { default: entry('splash'), game: entry('game') }, token: '', webViewMode: 1,
          dependencies: { webViewScripts: {} }, experiments: {}, share: from.get('friend') ? { userData: from.get('friend') } : undefined
        };
        content = String(content).replace('<head>', `<head><script>
          globalThis.devvit = ${JSON.stringify(devvit)}; globalThis.asked = [];
          addEventListener('message', ({ data }) => {
            if (data?.type !== 'devvit-internal') return;
            asked.push(data); console.log('Asked of Reddit:', JSON.stringify(data));
            if (data.immersiveMode?.entryUrl) location.href = data.immersiveMode.entryUrl;
          });</script>`);
      }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(content);
    })().catch((error: unknown) => { res.writeHead(404).end(String(error)); });
  }).listen(port);
  return { fake, today, answer: solveLastTen(unpackLastTen(LAST_TEN_LINES[today - 1]!)!)!, close: () => server.close() };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startPreview(4600);
  console.log('http://localhost:4600/?as=ann');
}
