import { lastTenClock, lastTenVerdict, LAST_TEN_EVENTS, packLastTen, packLastTenResult, type LastTenDay, type LastTenResult, unpackLastTenResult } from '@upndown/shared-types';
import type { UiResponse } from '@devvit/web/shared';
import { z } from 'zod';
import type { ResultsReply, TodayReply } from '../shared/api.js';
import { endOf, todayNo, type Bank } from './bank.js';
import { ensureToday, findPost, forgetPost, resultsComment } from './daily.js';
import { claimComment, firstTime, freeComment, readPlayer, resultOf, savePlayer } from './players.js';
import type { Ports, RequestContext } from './ports.js';
import { addCount, addResult, readResults } from './totals.js';

export const MAX_BODY = 4096;
export interface Asked { method: string; path: string; body: string; context: RequestContext }
export interface Answer { status: number; json: unknown }
const answer = (json: unknown, status = 200): Answer => ({ status, json });
const refuse = (status: number, error: string): Answer => ({ status, json: { error } });

const no = z.number().int().min(1).max(99_999);
const saveSchema = z.object({
  no,
  now: z.object({
    plays: z.array(z.object({ card: z.number().int().min(2).max(99), pile: z.enum(['up', 'down']) }).strict()).max(9),
    wrong: z.array(z.number().int().min(0).max(9999)).length(10),
    nudges: z.number().int().min(0).max(9999),
    seconds: z.number().min(0).max(10_000_000)
  }).strict(),
  result: z.string().max(40).optional()
}).strict();
const countSchema = z.object({ no, event: z.enum(LAST_TEN_EVENTS) }).strict();
const commentSchema = z.object({ no }).strict();

function read<T>(schema: z.ZodType<T>, body: string): T | null {
  if (body.length > MAX_BODY) return null;
  try { return schema.safeParse(JSON.parse(body)).data ?? null; } catch { return null; }
}

// The result as a comment: green, amber or red for each of the ten steps, which says nothing about the answer.
export function commentText(result: LastTenResult): string {
  const tiles = result.wrong.map((wrong) => (wrong === 0 ? '🟩' : wrong === 1 ? '🟨' : '🟥')).join('');
  return `UpNDown Daily No. ${result.no}: **${lastTenClock(result.seconds)}**. ${lastTenVerdict(result)}.\n\n${tiles}`;
}

export function createApp(ports: Ports, bank: Bank, picture: (day: LastTenDay) => string): (asked: Asked) => Promise<Answer> {
  const { redis, reddit } = ports;
  // The puzzle this post is for. A post made some other way shows today's.
  const postNo = (context: RequestContext): number => {
    const n = context.postData?.n;
    return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : todayNo(ports.now());
  };

  const today = async ({ userId }: RequestContext, day: LastTenDay): Promise<TodayReply> => {
    const current = todayNo(ports.now());
    const player = userId ? await readPlayer(redis, userId, day.no, current) : null;
    // On an older post only that puzzle counts: a streak is about days, and those are over.
    const done = !player ? {} : day.no === current ? player.done : player.result ? { [day.no]: player.result } : {};
    return {
      no: day.no, date: day.date, grade: day.grade, puzzle: packLastTen(day), nextAt: endOf(day.no), signedIn: Boolean(userId),
      saved: player && JSON.stringify({ done, now: player.now ? { no: day.no, ...player.now } : null, counted: Object.fromEntries(player.did.map((event) => [event, day.no])) }),
      commented: player?.commented ?? false
    };
  };

  const api = async (asked: Asked): Promise<Answer> => {
    const { userId, subredditName } = asked.context;
    const now = ports.now();
    const shown = bank.playable(postNo(asked.context), now);
    switch (`${asked.method} ${asked.path}`) {
      case 'GET /api/today':
        return shown ? answer(await today(asked.context, shown)) : refuse(404, 'There is no puzzle here.');
      case 'GET /api/results': {
        if (!shown) return refuse(404, 'There is no puzzle here.');
        const mine = userId ? await resultOf(redis, userId, shown.no) : null;
        const reply: ResultsReply = { no: shown.no, ...await readResults(redis, shown.no), mine: mine && packLastTenResult(mine) };
        return answer(reply);
      }
      case 'POST /api/latest': {
        const current = todayNo(now);
        const id = await findPost(ports, current) ?? (await ensureToday(ports, bank, subredditName, picture))?.id;
        return id ? answer({ id }) : refuse(503, 'Not up yet.');
      }
      case 'POST /api/save': {
        const body = read(saveSchema, asked.body);
        const day = body && bank.playable(body.no, now);
        if (!body || !day || day.no !== shown?.no) return refuse(400, 'Not a game.');
        if (!userId) return refuse(401, 'Not logged in.');
        const { result, ...rest } = body;
        const how = await savePlayer(redis, userId, day, result === undefined ? rest : { ...rest, result }, now);
        if (how === 'refused') return refuse(409, 'That does not follow from the game saved before.');
        if (how === 'finished') await addResult(redis, unpackLastTenResult(result!)!);
        return answer({ how });
      }
      case 'POST /api/count': {
        const body = read(countSchema, asked.body);
        if (!body || body.no !== shown?.no) return refuse(400, 'Not a count.');
        const { event } = body;
        if (event.startsWith('next') && shown.no !== todayNo(now)) return refuse(400, 'Not a count.');
        if (!userId) await addCount(redis, shown.no, event, false);
        // A finish is counted when the result is saved.
        else if (event !== 'finish' && await firstTime(redis, userId, shown.no, event)) await addCount(redis, shown.no, event, true);
        return answer({});
      }
      case 'POST /api/comment': {
        const body = read(commentSchema, asked.body);
        if (!body || body.no !== shown?.no) return refuse(400, 'Not a result.');
        if (!userId) return refuse(401, 'Log in to comment.');
        const result = await resultOf(redis, userId, shown.no);
        if (!result) return refuse(409, 'Your result is not saved yet. Try again in a moment.');
        const parent = await resultsComment(ports, shown.no);
        if (!parent) return refuse(503, 'The results thread is not up yet. Try again in a moment.');
        if (!await claimComment(redis, userId, shown.no)) return answer({ how: 'already' });
        try {
          await reddit.submitComment({ id: parent, text: commentText(result), runAs: 'USER' });
        } catch (error) {
          await freeComment(redis, userId, shown.no);
          ports.log('Reddit refused a result comment', error);
          return refuse(502, 'Reddit did not take the comment. Try again.');
        }
        await addCount(redis, shown.no, 'comment', true);
        return answer({ how: 'commented' });
      }
      default:
        return refuse(404, 'No such thing.');
    }
  };

  const menu = async (subredditName: string): Promise<UiResponse> => {
    const current = todayNo(ports.now());
    const known = await findPost(ports, current);
    const post = known && await reddit.getPostById(known).catch(() => null);
    const gone = post && (post.removed || post.authorName === '[deleted]');
    // Forgetting also clears the count of failed tries.
    if (!known || gone) await forgetPost(ports, current);
    const made = await ensureToday(ports, bank, subredditName, picture);
    if (!made) return { showToast: 'Today\'s puzzle could not be posted. The app\'s log says why.' };
    return {
      showToast: made.made ? 'Today\'s puzzle is up.' : 'Today\'s puzzle was up already.',
      navigateTo: `https://www.reddit.com/r/${subredditName}/comments/${made.id.slice(3)}`
    };
  };

  return async (asked) => {
    const { subredditName } = asked.context;
    if (asked.path.startsWith('/api/')) return api(asked);
    if (asked.method !== 'POST') return refuse(404, 'No such thing.');
    switch (asked.path) {
      case '/internal/cron/daily-post':
      case '/internal/triggers/on-app-install':
        await ensureToday(ports, bank, subredditName, picture);
        return answer({});
      case '/internal/menu/post-create':
        return answer(await menu(subredditName));
      default:
        return refuse(404, 'No such thing.');
    }
  };
}
