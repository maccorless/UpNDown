import { type LastTenResult, lastTenWrongTurns } from '@upndown/shared-types';
import { TIME_GROUP_NAMES, timeGroup } from '../shared/api.js';
import type { Redis } from './ports.js';

// One hash of plain numbers per puzzle, and nothing about who: how many started, finished, shared, came back the next day, and
// how many finished in each group of times. Logged-out players are counted apart ("out:start"), because they can be counted twice.
const keyOf = (no: number): string => `totals:${no}`;

export const addCount = async (redis: Redis, no: number, event: string, signedIn: boolean): Promise<void> => {
  await redis.hIncrBy(keyOf(no), signedIn ? event : `out:${event}`, 1);
};
export async function addResult(redis: Redis, result: LastTenResult): Promise<void> {
  const key = keyOf(result.no);
  await redis.hIncrBy(key, 'finish', 1);
  await redis.hIncrBy(key, `time:${timeGroup(result.seconds)}`, 1);
  if (result.nudges === 0 && lastTenWrongTurns(result) === 0) await redis.hIncrBy(key, 'clean', 1);
}
export async function readResults(redis: Redis, no: number): Promise<{ solved: number; clean: number; times: number[] }> {
  const all = await redis.hGetAll(keyOf(no));
  const at = (field: string): number => Number(all[field] ?? 0);
  return { solved: at('finish'), clean: at('clean'), times: TIME_GROUP_NAMES.map((_, i) => at(`time:${i}`)) };
}
