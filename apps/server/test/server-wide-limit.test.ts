import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { createIpRateLimiter } from '../src/auth/http-rate-limit.js';
import { resolveClientIp } from '../src/client-ip.js';

// With more trusted proxies set than there really are, a client can pad X-Forwarded-For so each request looks like a new
// address. The per-address limit then never fills, but the server-wide limit (ten times it) still does.
describe('the server-wide rate limit', () => {
  const req = (forwarded: string): Request => ({ headers: { 'x-forwarded-for': forwarded }, socket: { remoteAddress: '10.0.0.1' } }) as unknown as Request;

  it('padding the header does pick a new address each time (the reason for the backstop)', () => {
    const picked = new Set([1, 2, 3].map((n) => resolveClientIp(`6.6.6.${n}, a, b, c, d`, '10.0.0.1', 5)));
    expect(picked.size).toBe(3);
  });

  it('stops spoofed addresses at ten times the per-address limit', () => {
    let now = 0;
    const limiter = createIpRateLimiter(5, () => now);
    let allowed = 0;
    for (let n = 0; n < 100; n += 1) if (limiter.allow(req(`6.6.${Math.floor(n / 250)}.${n % 250}, a, b, c, d`), 'test', 3, 60_000)) allowed += 1;
    expect(allowed).toBe(30);
    now += 60_000;
    expect(limiter.allow(req('7.7.7.7, a, b, c, d'), 'test', 3, 60_000)).toBe(true);
    limiter.stop();
  });
});
