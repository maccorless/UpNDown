import type { Ports, RequestContext } from '../src/server/ports.js';
import type { Asked } from '../src/server/app.js';

// Devvit, as far as this app uses it, in memory. Also what the local preview runs on.
export const LINES = ['66.60.80.82.62.13.12.5.81.59.53.72', '37.22.68.82.16.92.32.19.67.80.6.10'];
export const DAY_1 = Date.parse('2026-12-21T12:00:00Z');
export const DAY_2 = DAY_1 + 86_400_000;

export function fakePorts(start: number) {
  const strings = new Map<string, { value: string; until: number }>();
  const hashes = new Map<string, Map<string, string>>();
  const hash = (key: string): Map<string, string> => hashes.get(key) ?? hashes.set(key, new Map()).get(key)!;
  const posts: Array<Record<string, any>> = [];
  const comments: Array<Record<string, any>> = [];
  const logs: string[] = [];
  const state = { now: start, failPosts: false, failComments: false, failMedia: false, removed: new Set<string>() };
  const live = (key: string): string | undefined => { const s = strings.get(key); return s && s.until > state.now ? s.value : undefined; };
  const ports: Ports = {
    now: () => state.now,
    log: (what, error) => { logs.push(`${what} ${error instanceof Error ? error.message : ''}`); },
    redis: {
      get: async (key) => live(key),
      set: async (key, value, options) => {
        if (options?.nx && live(key) !== undefined) return '';
        strings.set(key, { value, until: options?.expiration?.getTime() ?? Infinity });
        return 'OK';
      },
      del: async (...keys) => { for (const key of keys) { strings.delete(key); hashes.delete(key); } },
      hGet: async (key, field) => hash(key).get(field),
      hGetAll: async (key) => Object.fromEntries(hash(key)),
      hSet: async (key, values) => { for (const [f, v] of Object.entries(values)) hash(key).set(f, v); return Object.keys(values).length; },
      hSetNX: async (key, field, value) => { if (hash(key).has(field)) return 0; hash(key).set(field, value); return 1; },
      hDel: async (key, fields) => fields.filter((f) => hash(key).delete(f)).length,
      hIncrBy: async (key, field, by) => { const n = Number(hash(key).get(field) ?? 0) + by; hash(key).set(field, String(n)); return n; },
      expire: async () => undefined
    },
    reddit: {
      submitCustomPost: async (options) => {
        await Promise.resolve();
        if (state.failPosts) throw new Error('Reddit is down');
        posts.push(options);
        return { id: `t3_post${posts.length}` };
      },
      submitComment: async (options) => {
        if (state.failComments) throw new Error('Reddit is down');
        const comment = { ...options, sticky: false };
        comments.push(comment);
        return { id: `t1_comment${comments.length}`, distinguish: async (sticky) => { comment.sticky = Boolean(sticky); } };
      },
      getPostById: async (id) => ({ removed: state.removed.has(id), authorName: 'last-ten' })
    },
    media: { upload: async () => { if (state.failMedia) throw new Error('No media'); return { mediaId: 'm', mediaUrl: 'https://i.redd.it/m.png' }; } }
  };
  return { ports, state, posts, comments, logs, hashes };
}
export const ask = (method: string, path: string, body: unknown, context: Partial<RequestContext>): Asked =>
  ({ method, path, body: typeof body === 'string' ? body : JSON.stringify(body), context: { userId: undefined, postData: undefined, subredditName: 'LastTen', ...context } });
