import { packLastTen, type LastTenDay } from '@upndown/shared-types';
import { todayNo, type Bank } from './bank.js';
import type { Ports } from './ports.js';

// One post a day, however often this is asked for. Redis remembers the post of each puzzle ("post:<no>") and a lock keeps two
// callers from posting at once. The hourly job, a new install, the moderator menu and a player asking for the next puzzle all
// come here, so a missed hour mends itself.
const LOCK_MS = 5 * 60_000;
// Reddit can make a post and still answer with an error. Trying every hour would then fill the subreddit, so after this many
// tries only a moderator, from the menu, can try again.
const MAX_TRIES = 3;
const keyOf = (no: number): string => `post:${no}`;
export type PostId = `t3_${string}`;
export type CommentId = `t1_${string}`;

export const postTitle = (no: number): string => `UpNDown Daily No. ${no}: ten cards, one answer`;
export const RESULTS_COMMENT = [
  '**Results go here.** Finished? Use *Comment my result* in the game, or just reply with your time.',
  'Talk about the puzzle itself anywhere else in the thread, and please hide the order of the cards with spoiler tags: `>!like this!<`.'
].join('\n\n');
const FALLBACK = 'UpNDown Daily is a daily card puzzle: ten cards, two piles, exactly one answer. It plays inside this post in the Reddit app and on reddit.com.';

export const findPost = async ({ redis }: Pick<Ports, 'redis'>, no: number): Promise<PostId | undefined> =>
  await redis.hGet(keyOf(no), 'id') as PostId | undefined;
export const forgetPost = async ({ redis }: Pick<Ports, 'redis'>, no: number): Promise<void> => { await redis.del(keyOf(no)); };

async function addPicture(ports: Ports, day: LastTenDay, picture: (day: LastTenDay) => string): Promise<string | undefined> {
  try {
    return (await ports.media.upload({ url: picture(day), type: 'image' })).mediaUrl;
  } catch (error) {
    // The post matters more than its preview picture.
    ports.log('No preview picture for this post', error);
    return undefined;
  }
}

/** The pinned comment that result comments reply to; made now if an earlier try failed. */
export async function resultsComment(ports: Ports, no: number): Promise<CommentId | undefined> {
  const { redis, reddit } = ports;
  const fields = await redis.hGetAll(keyOf(no));
  if (fields.comment) return fields.comment as CommentId;
  if (!fields.id) return undefined;
  const lock = `lock:comment:${no}`;
  if (!await take(ports, lock)) return undefined;
  try {
    const comment = await reddit.submitComment({ id: fields.id as PostId, text: RESULTS_COMMENT, runAs: 'APP' });
    await redis.hSet(keyOf(no), { comment: comment.id });
    await comment.distinguish(true);
    return comment.id;
  } catch (error) {
    ports.log('The results comment was not made or not pinned', error);
    return (await redis.hGet(keyOf(no), 'comment')) as CommentId | undefined;
  } finally {
    await redis.del(lock);
  }
}

async function take({ redis, now }: Ports, lock: string): Promise<boolean> {
  const mine = `${now()}-${Math.random()}`;
  await redis.set(lock, mine, { nx: true, expiration: new Date(now() + LOCK_MS) });
  return (await redis.get(lock)) === mine;
}

export type Ensured = { no: number; id: PostId; made: boolean };
export async function ensureToday(ports: Ports, bank: Bank, subredditName: string, picture: (day: LastTenDay) => string): Promise<Ensured | null> {
  const no = todayNo(ports.now());
  const day = bank.playable(no, ports.now());
  if (!day) { ports.log(`There is no puzzle for day ${no}. This build holds ${bank.size}.`); return null; }
  let id = await findPost(ports, no);
  let made = false;
  if (!id) {
    const lock = `lock:post:${no}`;
    if (!await take(ports, lock)) return null;
    try {
      id = await findPost(ports, no);
      if (!id) {
        if (await ports.redis.hIncrBy(keyOf(no), 'tries', 1) > MAX_TRIES) {
          ports.log(`Gave up on the post for No. ${no} after ${MAX_TRIES} tries. A moderator can try again from the menu.`);
          return null;
        }
        const shareImageUrl = await addPicture(ports, day, picture);
        const post = await ports.reddit.submitCustomPost({
          subredditName, title: postTitle(no), entry: 'default',
          // Today's board, so the post can draw itself at once. Never a coming one.
          postData: { n: no, p: packLastTen(day), g: day.grade },
          textFallback: { text: FALLBACK },
          ...(shareImageUrl ? { styles: { shareImageUrl } } : {})
        });
        id = post.id;
        made = true;
        await ports.redis.hSet(keyOf(no), { id });
      }
    } finally {
      await ports.redis.del(lock);
    }
  }
  await resultsComment(ports, no);
  return { no, id, made };
}
