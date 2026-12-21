import { connect, type Socket as NetSocket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRealtimeServer } from '../src/index.js';

// GHSA-v775-f652-7rv6: an upgrade request on a path that is not Socket.IO's, reset before engine.io's timer, raised an
// error with no listener and stopped the server. The server must keep answering.
describe('a websocket upgrade that is reset at once', () => {
  let server: ReturnType<typeof createRealtimeServer>;
  let port = 0;
  beforeEach(async () => {
    server = createRealtimeServer(0);
    await new Promise<void>((resolve) => server.httpServer.listen(0, () => resolve()));
    port = (server.httpServer.address() as AddressInfo).port;
  });
  afterEach(async () => {
    await new Promise<void>((resolve) => server.httpServer.close(() => resolve()));
  });

  it('does not stop the server', async () => {
    const errors: unknown[] = [];
    const onError = (err: unknown) => errors.push(err);
    process.on('uncaughtException', onError);
    try {
      for (let i = 0; i < 5; i += 1) {
        await new Promise<void>((resolve) => {
          const socket: NetSocket = connect(port, '127.0.0.1', () => {
            socket.write('GET /not-socket-io HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
            setTimeout(() => { socket.resetAndDestroy(); resolve(); }, 20);
          });
          socket.on('error', () => resolve());
        });
      }
      await new Promise((resolve) => setTimeout(resolve, 1300));
      const health = await fetch(`http://127.0.0.1:${port}/health`);
      expect(health.status).toBe(200);
      expect(errors).toEqual([]);
    } finally {
      process.off('uncaughtException', onError);
    }
  }, 10_000);
});
