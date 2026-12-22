import { packLastTenResult, unpackLastTenResult } from '@upndown/shared-types';
import { lastTenOnTrack, lastTenPosition, lastTenCardsLeft, newLastTen, playLastTen, type LastTenGame } from '@upndown/engine';
import type { LastTenDay, LastTenResult } from '@upndown/shared-types';
import type { SaveBody } from '../shared/api.js';
import { endOf, todayNo } from './bank.js';
import type { Redis } from './ports.js';

// One Redis hash per logged-in player, gone 30 days after their last visit. Fields, by puzzle number:
//   now:<no>  the unfinished game      done:<no>  the result, finished on the puzzle's own day (what a streak counts)
//   late:<no> a result from a later day      did:<no>:<event>  counted once already      said:<no>  result commented
const KEEP_SECONDS = 30 * 86_400;
const KEEP_RESULTS = 400;
const KEEP_MARKS = 7;
// A game begun just before midnight still counts for its day.
const GRACE_MS = 60 * 60_000;

const keyOf = (userId: string): string => `player:${userId}`;
type Now = SaveBody['now'];
export interface Player {
  now: Now | null;
  /** Result of this puzzle, on its day or later. */
  result: string | null;
  /** All results finished on their own day. */
  done: Record<string, string>;
  did: string[];
  commented: boolean;
}

export async function readPlayer(redis: Redis, userId: string, no: number, today: number): Promise<Player> {
  const key = keyOf(userId);
  const fields = await redis.hGetAll(key);
  const done: Record<string, string> = {};
  const did: string[] = [];
  const old: string[] = [];
  for (const [field, value] of Object.entries(fields)) {
    const [kind, at, event] = field.split(':');
    const age = today - Number(at);
    if (kind === 'done') done[at!] = value;
    if (kind === 'did' && Number(at) === no) did.push(event!);
    if (age > (kind === 'done' || kind === 'late' ? KEEP_RESULTS : KEEP_MARKS) && Number(at) !== no) old.push(field);
  }
  if (old.length > 0) await redis.hDel(key, old);
  if (Object.keys(fields).length > 0) await redis.expire(key, KEEP_SECONDS);
  let now: Now | null = null;
  try { now = JSON.parse(fields[`now:${no}`] ?? 'null') as Now | null; } catch { /* Unreadable: start again. */ }
  return { now, done, did, result: done[no] ?? fields[`late:${no}`] ?? null, commented: fields[`said:${no}`] !== undefined };
}

/** The game as it stands after these plays, or null if any of them is not legal. */
const replay = (day: LastTenDay, now: Now): LastTenGame | null =>
  now.plays.reduce<LastTenGame | null>((game, { card, pile }) => game && playLastTen(game, card, pile), newLastTen(day));

export type Saved = 'saved' | 'finished' | 'already' | 'refused';

// Saves an unfinished game or a result. The clock runs on the player's device, so a time cannot be proved; everything else is
// checked: the plays are legal, a result follows from a game one right card from the end, and nothing gets better by saving
// again (wrong turns, nudges and the clock only go up).
export async function savePlayer(redis: Redis, userId: string, day: LastTenDay, body: SaveBody, at: number): Promise<Saved> {
  const key = keyOf(userId);
  const { no } = day;
  const [done, late, before] = await Promise.all([redis.hGet(key, `done:${no}`), redis.hGet(key, `late:${no}`), redis.hGet(key, `now:${no}`)]);
  if (done || late) return 'already';
  const game = replay(day, body.now);
  if (!game || game.wrong.some((wrong, i) => wrong > body.now.wrong[i]!)) return 'refused';
  if (before) {
    const was = JSON.parse(before) as Now;
    if (body.now.nudges < was.nudges || body.now.seconds < was.seconds || was.wrong.some((wrong, i) => wrong > body.now.wrong[i]!)) return 'refused';
  }
  if (body.result === undefined) {
    await redis.hSet(key, { [`now:${no}`]: JSON.stringify(body.now) });
    await redis.expire(key, KEEP_SECONDS);
    return 'saved';
  }
  const result = unpackLastTenResult(body.result);
  const least = { no, seconds: Math.floor(body.now.seconds), wrong: body.now.wrong, nudges: body.now.nudges };
  if (!result || result.no !== no || result.seconds < Math.min(least.seconds, 5999) || result.seconds < 1
    || packLastTenResult({ ...least, seconds: result.seconds }) !== body.result
    || lastTenCardsLeft(lastTenPosition(game)) !== 1 || !lastTenOnTrack(game)) return 'refused';
  const onTime = todayNo(at) === no || at < endOf(no) + GRACE_MS;
  const first = await redis.hSetNX(key, `${onTime ? 'done' : 'late'}:${no}`, body.result);
  await redis.hDel(key, [`now:${no}`]);
  await redis.expire(key, KEEP_SECONDS);
  return first === 1 ? 'finished' : 'already';
}

/** True the first time this player does this for this puzzle. */
export async function firstTime(redis: Redis, userId: string, no: number, event: string): Promise<boolean> {
  const first = await redis.hSetNX(keyOf(userId), `did:${no}:${event}`, '1');
  await redis.expire(keyOf(userId), KEEP_SECONDS);
  return first === 1;
}
export const claimComment = async (redis: Redis, userId: string, no: number): Promise<boolean> =>
  (await redis.hSetNX(keyOf(userId), `said:${no}`, '1')) === 1;
export const freeComment = async (redis: Redis, userId: string, no: number): Promise<void> => { await redis.hDel(keyOf(userId), [`said:${no}`]); };
export const resultOf = async (redis: Redis, userId: string, no: number): Promise<LastTenResult | null> => {
  const code = await redis.hGet(keyOf(userId), `done:${no}`) ?? await redis.hGet(keyOf(userId), `late:${no}`);
  return code ? unpackLastTenResult(code) : null;
};
