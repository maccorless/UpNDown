import type { context, media, reddit, redis } from '@devvit/web/server';

// The parts of Devvit this app uses, so tests and the local preview can stand in for them.
export type Redis = Pick<typeof redis, 'get' | 'set' | 'del' | 'hGet' | 'hGetAll' | 'hSet' | 'hSetNX' | 'hDel' | 'hIncrBy' | 'expire'>;
type Reddit = typeof reddit;
export interface RedditPort {
  submitCustomPost: (options: Parameters<Reddit['submitCustomPost']>[0]) => Promise<{ id: `t3_${string}` }>;
  submitComment: (options: Parameters<Reddit['submitComment']>[0]) => Promise<{ id: `t1_${string}`; distinguish: (sticky?: boolean) => Promise<void> }>;
  getPostById: (id: `t3_${string}`) => Promise<{ removed: boolean; authorName: string }>;
}
export type Media = Pick<typeof media, 'upload'>;
export type RequestContext = Pick<typeof context, 'userId' | 'postData' | 'subredditName'>;

export interface Ports { redis: Redis; reddit: RedditPort; media: Media; now: () => number; log: (what: string, error?: unknown) => void }
