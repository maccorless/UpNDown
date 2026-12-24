import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadTableRobot, startLog, viewOf, type View } from '../src/table-robot/index.js';
import { RobotThread, type ThreadOptions } from '../src/table-robot/thread.js';
import { boardOf, fixtureGames, manyGames, seedOf, startOf } from './helpers/table-robot.js';

vi.mock('node:fs', async (original) => { const fs = await original<typeof import('node:fs')>(); return { ...fs, existsSync: vi.fn(fs.existsSync) }; });

const model = fileURLToPath(new URL('../../../packages/engine/models/table-two.bin', import.meta.url));
const program = (code: string): URL => new URL(`data:text/javascript,${encodeURIComponent(`import { parentPort } from 'node:worker_threads'; ${code}`)}`);
const game = fixtureGames().find((g) => !g.people[0])!;
const state = startOf(game);
const view: View = viewOf(startLog(state, 'run', {}), state, 0, 'run', boardOf(game.moves[0]!.marks))!;
const move = (a: { type: string; card?: number; pile?: number }): string => (a.type === 'play' ? `P${a.card}:${a.pile}` : 'E');

// Whatever happens to the thread, the table gets an answer or null, in time, so that it can go on with the older robot.
describe('the thread the table robot thinks in', () => {
  const threads: RobotThread[] = [];
  const said: string[] = [];
  const thread = (options: ThreadOptions, network = model): RobotThread => { const t = new RobotThread(network, options, (m) => said.push(m)); threads.push(t); return t; };
  afterEach(() => { for (const t of threads.splice(0)) t.stop(); said.length = 0; });
  const timed = async (t: RobotThread) => { const from = Date.now(); const answer = await t.ask(view, seedOf(game.moves[0]!.seed)); return { answer, ms: Date.now() - from }; };

  it('gives the robot\'s move, to several tables at once', async () => {
    const t = thread({ limitMs: 30_000 });
    const answers = await Promise.all([1, 2, 3].map(() => timed(t)));
    for (const { answer } of answers) expect(move(answer!.action)).toBe(game.moves[0]!.move);
  }, 40_000);

  it('answers with the network\'s first choice when there is no time left to think', async () => {
    const t = thread({ limitMs: 0, graceMs: 30_000 });
    const { answer } = await timed(t);
    expect(answer).toMatchObject({ cutShort: true, worlds: 0 });
  }, 40_000);

  it('gives null in time when the thread hangs, and ends it', async () => {
    const t = thread({ limitMs: 50, graceMs: 50, silentMs: 200, program: program('for (;;);') });
    const { answer, ms } = await timed(t);
    expect(answer).toBeNull();
    expect(ms).toBeLessThan(2_000);
    await expect.poll(() => said.join(), { timeout: 5_000 }).toContain('stopped answering');
    expect((await timed(t)).ms).toBeLessThan(50); // resting: no wait at all
  });

  it('gives null at once when the thread dies, rests, and then starts a new one', async () => {
    const t = thread({ limitMs: 20_000, restMs: 300, program: program('process.exit(1);') });
    expect((await timed(t)).answer).toBeNull();
    expect(said).toHaveLength(1);
    expect((await timed(t)).answer).toBeNull();
    expect(said).toHaveLength(1); // nothing was started while it rested
    await new Promise((r) => { setTimeout(r, 350); });
    expect((await timed(t)).answer).toBeNull();
    expect(said).toHaveLength(2);
  }, 30_000);

  it('gives null when the network file is missing or is not a network', async () => {
    for (const file of [`${model}.missing`, fileURLToPath(import.meta.url)]) expect((await timed(thread({ limitMs: 20_000 }, file))).answer).toBeNull();
  }, 40_000);

  it('gives null when the robot fails on a question, and goes on answering', async () => {
    const t = thread({ limitMs: 20_000 });
    expect(await t.ask({ ...view, public: { ...view.public, past: [] } })).toBeNull();
    expect(said.join()).toContain('could not answer');
    expect((await timed(t)).answer).not.toBeNull();
  }, 40_000);

  it('a thread that is only late is kept', async () => {
    const t = thread({ limitMs: 20, graceMs: 20, silentMs: 400, program: program(`parentPort.on('message', (q) => setTimeout(() => parentPort.postMessage({ id: q.id }), 100));`) });
    expect((await timed(t)).answer).toBeNull();
    await new Promise((r) => { setTimeout(r, 700); });
    expect(said).toEqual([]);
  });

  it('answers open questions with null when it is stopped', async () => {
    const t = thread({ limitMs: 20_000, program: program(`parentPort.on('message', () => {});`) });
    const open = timed(t);
    t.stop();
    expect((await open).answer).toBeNull();
  });

  it('starts no thread again once it is stopped', async () => {
    const t = thread({ limitMs: 20_000 });
    expect(t.warm()).toBe(true);
    t.stop();
    expect(t.warm()).toBe(false);
    expect(await timed(t)).toMatchObject({ answer: null });
    expect(said).toEqual([]);
  });
});

describe('one robot for two, another for more', () => {
  it('answers a view of each kind with its own network', async () => {
    const robot = loadTableRobot({}, () => undefined, { limitMs: 30_000 })!;
    for (const g of [fixtureGames().find((x) => !x.people[0])!, ...manyGames()]) {
      const start = startOf(g);
      const seen = viewOf(startLog({ ...start, players: start.players.map((p) => ({ ...p, robot: true })) }, 'run', {}), start, 0, 'run', boardOf(g.moves[0]!.marks))!;
      seen.public.people = g.people;
      const action = await robot.choose(seen);
      expect(action).not.toBeNull();
      // The robot for more than two has no chance of its own, so its move is known.
      if (g.people.length > 2) expect(action!.type === 'trade' ? `T${action!.card}` : action!.type === 'skip' ? 'S' : move(action!)).toBe(g.moves[0]!.move);
    }
    robot.stop();
  }, 60_000);
});

describe('switching the table robot off', () => {
  it('is on by default, and off with TABLE_ROBOT=off, with ROBOT_BRAIN=heuristic, or without its file', () => {
    const on = loadTableRobot({});
    expect(on).not.toBeNull();
    on!.stop();
    expect(loadTableRobot({ TABLE_ROBOT: 'off' })).toBeNull();
    expect(loadTableRobot({ ROBOT_BRAIN: 'heuristic' })).toBeNull();
  });

  it('warns when its file is missing or will not load, so that a deploy without it is noticed; switched off is no warning', async () => {
    const levels = (env: NodeJS.ProcessEnv): string[] => { const out: string[] = []; loadTableRobot(env, (_message, level) => out.push(level))?.stop(); return out; };
    expect(levels({})).toEqual(['info', 'info']);
    expect(levels({ TABLE_ROBOT: 'off' })).toEqual(['info']);
    vi.mocked(existsSync).mockReturnValue(false);
    expect(levels({})).toEqual(['warn', 'warn']);
    vi.mocked(existsSync).mockRestore();
    const said: string[] = [];
    const broken = loadTableRobot({ TABLE_ROBOT_PATH: fileURLToPath(import.meta.url) }, (_message, level) => said.push(level))!;
    broken.warm(2);
    await expect.poll(() => said, { timeout: 20_000 }).toEqual(['info', 'info', 'warn']);
    broken.stop();
  }, 30_000);
});
