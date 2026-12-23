import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LAST_TEN_EPOCH } from '@upndown/shared-types';
import { vi } from 'vitest';
import { createRealtimeServer } from '../../src/index.js';

const DAY_MS = 86_400_000;
/** A time on the day of puzzle `no`. */
export const onDay = (no: number, time = '12:00:00'): number => Date.parse(`${LAST_TEN_EPOCH}T${time}Z`) + (no - 1) * DAY_MS;

// Well-formed and all different, not solvable: the server never plays them.
export const packedPuzzle = (no: number): string => Array.from({ length: 12 }, (_, i) => 2 + ((no * 5 + i * 8 + Math.floor(no / 98)) % 98)).join('.');
export const bankText = (size: number): string => `${Array.from({ length: size }, (_, i) => `${i + 1} ${packedPuzzle(i + 1)} 3.10`).join('\n')}\n`;

export function lockBank(text: string, key: Buffer): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]);
}

const PAGE = (title: string): string => `<!doctype html><html><head><title>${title}</title>\n<!--preview--></head><body><div id="root"></div></body></html>`;

export interface Reply { status: number; headers: IncomingHttpHeaders; body: Buffer; text: string; json: () => any }
export interface LastTenRig {
  get: (path: string, headers?: Record<string, string>) => Promise<Reply>;
  send: (method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<Reply>;
  logs: string[];
  stop: () => Promise<void>;
  keyText: string;
  distDir: string;
}

const VARS = ['LAST_TEN_DIR', 'LAST_TEN_KEY', 'LAST_TEN_FEED_KEYS', 'LAST_TEN_COUNTING', 'LAST_TEN_STATS_KEY', 'PUBLIC_BASE_URL', 'ALLOWED_ORIGINS', 'CLIENT_DIST_DIR'];

// A whole server on a puzzle bank made for the test, on the day of puzzle `day`.
export async function lastTenRig(options: { day?: number; env?: Record<string, string | undefined>; open?: number | null; locked?: number | null } = {}): Promise<LastTenRig> {
  const { day = 40, open = 42, locked = 100 } = options;
  vi.useFakeTimers({ toFake: ['Date'], now: onDay(day) });
  const root = mkdtempSync(path.join(tmpdir(), 'last-ten-'));
  const puzzles = path.join(root, 'puzzles');
  const distDir = path.join(root, 'dist');
  mkdirSync(puzzles);
  mkdirSync(distDir);
  const key = randomBytes(32);
  if (open) writeFileSync(path.join(puzzles, 'last-ten-open.txt'), bankText(open));
  if (locked) writeFileSync(path.join(puzzles, 'last-ten-bank.enc'), lockBank(bankText(locked), key));
  writeFileSync(path.join(distDir, 'index.html'), PAGE('UpNDown'));
  writeFileSync(path.join(distDir, 'last-ten.html'), PAGE('UpNDown Daily'));
  for (const name of VARS) delete process.env[name];
  const env: Record<string, string | undefined> = {
    LAST_TEN_DIR: puzzles, LAST_TEN_KEY: key.toString('base64url'), PUBLIC_BASE_URL: 'https://play.example', ALLOWED_ORIGINS: 'https://play.example', CLIENT_DIST_DIR: distDir, ...options.env
  };
  for (const [name, value] of Object.entries(env)) if (value !== undefined) process.env[name] = value;

  const logs: string[] = [];
  const sink = (line: unknown): void => { logs.push(String(line)); };
  const spies = (['log', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(sink));
  const server = createRealtimeServer(0);
  await new Promise<void>((resolve) => server.httpServer.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.httpServer.address() as AddressInfo;

  // Plain http: fetch would not let a test set Host, and adds cache headers of its own.
  const send: LastTenRig['send'] = (method, target, body, headers = {}) => new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
    const req = request({ host: '127.0.0.1', port, method, path: target, agent: false, headers: { ...(payload === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }), ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const whole = Buffer.concat(chunks);
        resolve({ status: res.statusCode!, headers: res.headers, body: whole, text: whole.toString('utf8'), json: () => JSON.parse(whole.toString('utf8')) });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
  return {
    get: (target, headers) => send('GET', target, undefined, headers), send, logs, keyText: key.toString('base64url'), distDir,
    stop: async () => {
      // Socket.IO has closed the HTTP server by the time stop() closes it again, which it reports as an error.
      await server.stop().catch((err: { code?: string }) => { if (err.code !== 'ERR_SERVER_NOT_RUNNING') throw err; });
      for (const spy of spies) spy.mockRestore();
      for (const name of VARS) delete process.env[name];
      vi.useRealTimers();
      rmSync(root, { recursive: true, force: true });
    }
  };
}
