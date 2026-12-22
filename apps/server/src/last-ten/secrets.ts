import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

const digest = (text: string): Buffer => createHash('sha256').update(text).digest();
// Hashed first, so neither the time taken nor an early exit tells the length or a prefix.
export const sameSecret = (a: string, b: string): boolean => timingSafeEqual(digest(a), digest(b));

export function bearerOf(req: Request): string | undefined {
  return /^Bearer +(\S+) *$/i.exec(req.headers.authorization ?? '')?.[1];
}
