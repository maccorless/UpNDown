import type { IncomingMessage } from 'node:http';
import { context, createServer, getServerPort, media, reddit, redis } from '@devvit/web/server';
import { LAST_TEN_LINES } from '../../generated/bank.js';
import { createApp, MAX_BODY, type Answer } from './app.js';
import { openBank } from './bank.js';
import { boardPicture } from './picture.js';

const log = (what: string, error?: unknown): void => { console.error(`[last-ten] ${what}${error === undefined ? '' : `: ${error instanceof Error ? error.message : String(error)}`}`); };
const app = createApp({ redis, reddit, media, now: Date.now, log }, openBank(LAST_TEN_LINES), boardPicture);

// Reddit's own calls (install, schedule) can be bigger than a player's; app.ts holds players to MAX_BODY.
async function bodyOf(req: IncomingMessage, most: number): Promise<string | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > most) return null;
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

createServer(async (req, res) => {
  let reply: Answer;
  try {
    const url = new URL(req.url ?? '/', 'http://app');
    const body = await bodyOf(req, url.pathname.startsWith('/api/') ? MAX_BODY : 1_000_000);
    reply = body === null ? { status: 413, json: { error: 'Too big.' } }
      : await app({ method: req.method ?? 'GET', path: url.pathname, body, context });
  } catch (error) {
    log(`${req.method} ${req.url} failed`, error);
    reply = { status: 500, json: { error: 'Something went wrong.' } };
  }
  const text = JSON.stringify(reply.json);
  res.writeHead(reply.status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' });
  res.end(text);
}).listen(getServerPort());
