import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { mcnemarPValue, playGameWith, weightedPolicy } from '../../../packages/engine/src/index.js';
import { soloHint } from '../../../apps/client/src/cheats.js';
import { applyMove, cheater, CommandPlayer, deal, devDeck, devSeed, legalMoves, makePlayer, parsePlayers, parseReply, playOne, readSealed, requestOf, ROOT, SETTINGS, type GameResult } from './lib.js';
import { checkHidden, midGamePositions, passes } from './hidden.js';
import { comparePair, exactMcNemar, summarise, wilsonInterval } from './statistics.js';

const EXAMPLE = 'node tools/solitaire/eval/example-robot.mjs';
const tmp = mkdtempSync(path.join(os.tmpdir(), 'referee-'));
afterAll(() => { rmSync(tmp, { recursive: true }); });

const row = (won: boolean, extra: Partial<GameResult> = {}): GameResult => ({ won, cardsLeft: won ? 0 : 10, drawLeft: 0, moves: 10, ms: 20, maxMs: 5, ...extra });

describe('statistics', () => {
  it('gives the known Wilson interval', () => {
    const [low, high] = wilsonInterval(10, 100);
    expect(low).toBeCloseTo(0.0552, 4);
    expect(high).toBeCloseTo(0.1744, 4);
  });
  it('gives exact McNemar values worked out by hand, and agrees with the engine up to 1,000', () => {
    expect(exactMcNemar(0, 0)).toBe(1);
    expect(exactMcNemar(5, 5)).toBe(1);
    expect(exactMcNemar(0, 5)).toBeCloseTo(2 / 32, 12);
    expect(exactMcNemar(8, 2)).toBeCloseTo((2 * (1 + 10 + 45)) / 1024, 12);
    expect(exactMcNemar(450, 550)).toBeCloseTo(mcnemarPValue(450, 550), 9);
    expect(exactMcNemar(1500, 1650)).toBeCloseTo(mcnemarPValue(1500, 1650), 3);
    expect(exactMcNemar(100, 3000)).toBeLessThan(1e-200);
  });
  it('counts pairs and faults', () => {
    const a = [row(true), row(true), row(false), row(false)];
    const b = [row(true), row(false), row(true), row(false, { fault: 'illegal' })];
    expect(comparePair(a, b)).toMatchObject({ both: 1, onlyA: 1, onlyB: 1, neither: 1, p: 1, diff: 0 });
    expect(summarise(b)).toMatchObject({ games: 4, wins: 2, cardsLeft: 5, msPerMove: 2, faults: { illegal: 1 } });
    expect(() => comparePair(a, b.slice(1))).toThrow();
  });
});

describe('protocol', () => {
  it('tells a robot only the four public fields, sorted', () => {
    const state = deal(devDeck(0));
    const r = requestOf(state);
    expect(Object.keys(r)).toEqual(['tops', 'hand', 'drawCount', 'unseen']);
    expect(r.tops).toEqual([1, 1, 100, 100]);
    expect(r.hand).toEqual(devDeck(0).slice(0, 7).sort((x, y) => x - y));
    expect(r.unseen).toEqual(devDeck(0).slice(7).sort((x, y) => x - y));
    expect(r.drawCount).toBe(91);
  });
  it('reads players and replies', () => {
    expect(parsePlayers('hint,cmd:foo --x 1,2,robot,cmd:bar')).toEqual(['hint', 'cmd:foo --x 1,2', 'robot', 'cmd:bar']);
    expect(() => parsePlayers('hint,nobody')).toThrow();
    expect(parseReply('{"card":5,"pile":0}')).toEqual({ card: 5, pile: 0 });
    for (const bad of ['', 'null', '[]', '{"card":"5","pile":0}', '{"card":5}', '{"card":5.5,"pile":0}']) expect(parseReply(bad)).toBeNull();
  });
  it('lets the engine refuse moves', () => {
    const state = deal(devDeck(0));
    expect(applyMove(state, legalMoves(state)[0]!)).not.toBeNull();
    expect(applyMove(state, { card: requestOf(state).unseen[0]!, pile: 0 })).toBeNull();
    expect(applyMove(state, { card: requestOf(state).hand[0]!, pile: 7 })).toBeNull();
  });
  it('plays the example robot, the same way each time', async () => {
    const robot = makePlayer(`cmd:${EXAMPLE}`);
    const one = await playOne(robot, devDeck(1));
    const two = await playOne(robot, devDeck(1));
    robot.close();
    expect(one.fault).toBeUndefined();
    expect(one.moves + one.cardsLeft).toBe(98);
    expect([two.moves, two.won]).toEqual([one.moves, one.won]);
  });
  it.each([['illegal', 'illegal', 2], ['garbage', 'malformed', 2], ['chatty', 'malformed', 3], ['crash', 'crash', 2], ['hang', 'timeout', 2]])('counts a robot that turns %s as a loss, then recovers', async (mode, fault, moves) => {
    const robot = new CommandPlayer('x', `${EXAMPLE} ${mode}`, 1500);
    const lost = await playOne(robot, devDeck(1));
    expect(lost).toMatchObject({ won: false, fault, moves });
    if (fault !== 'illegal' && fault !== 'malformed') expect((await playOne(robot, devDeck(2))).moves).toBe(2);
    robot.close();
  });
  it('stops the run when a robot never starts', async () => {
    await expect(playOne(new CommandPlayer('x', 'exit 1', 5000), devDeck(1))).rejects.toThrow('never answered');
  });
});

describe('built-in players', () => {
  it('scores written games as the engine simulator does', async () => {
    const written = makePlayer('written');
    for (let d = 0; d < 40; d += 1) {
      const mine = await playOne(written, devDeck(d));
      const theirs = playGameWith(SETTINGS, 1, devSeed(d), weightedPolicy());
      expect([mine.won, mine.cardsLeft, mine.drawLeft, mine.moves]).toEqual([theirs.outcome === 'won', theirs.cardsLeft, theirs.drawLeft, theirs.steps]);
    }
  });
  it('gives exactly the hint the site gives', async () => {
    const weights = JSON.parse(readFileSync(path.join(ROOT, 'apps/client/public/models/hint.json'), 'utf8')) as unknown;
    vi.stubGlobal('fetch', () => Promise.resolve({ ok: true, json: () => Promise.resolve(weights) }));
    const hint = makePlayer('hint');
    let differsFromWritten = 0;
    for (let d = 0; d < 5; d += 1) {
      let state = deal(devDeck(d));
      while (state.gamePhase === 'playing') {
        const move = await hint.choose(state);
        if ('fault' in move) throw new Error('fault');
        const site = await soloHint(state, 'p1');
        expect(site).toMatchObject({ cardId: `c-${move.card}`, pileId: move.pile });
        if (JSON.stringify(await makePlayer('written').choose(state)) !== JSON.stringify(move)) differsFromWritten += 1;
        state = applyMove(state, move)!;
      }
    }
    vi.unstubAllGlobals();
    // Otherwise the site's fallback (the written strategy) could have made the two agree.
    expect(differsFromWritten).toBeGreaterThan(20);
  });
});

describe('hidden information', () => {
  it('passes honest players and catches both cheats', async () => {
    const positions = await midGamePositions(60, 0);
    for (const spec of ['hint', 'robot', 'written', `cmd:${EXAMPLE}`]) {
      const player = makePlayer(spec);
      expect(passes(await checkHidden(player, positions, 3))).toBe(true);
      player.close();
    }
    expect((await checkHidden(cheater(), positions, 3)).moveLeaks).toBeGreaterThan(20);
    expect((await checkHidden(makePlayer('written'), positions, 3, (s) => s.drawPile.map((c) => c.value))).requestLeaks).toBeGreaterThan(50);
  });
});

describe('referee', () => {
  const run = (...args: string[]): { status: number | null; text: string } => {
    const r = spawnSync('npx', ['tsx', 'tools/solitaire/eval/referee.ts', ...args], { cwd: ROOT, encoding: 'utf8' });
    return { status: r.status, text: r.stdout + r.stderr };
  };
  it('resumes to the same results as one run, and refuses to overwrite', () => {
    const [a, b] = [path.join(tmp, 'a.json'), path.join(tmp, 'b.json')];
    const players = `written,cmd:${EXAMPLE}`;
    const outcome = (f: string): unknown => Object.entries((JSON.parse(readFileSync(f, 'utf8')) as { results: Record<string, Record<string, GameResult>> }).results)
      .map(([p, rs]) => [p, Object.entries(rs).map(([i, r]) => [i, r.won, r.cardsLeft, r.moves])]);
    expect(run('--players', players, '--deals', '12', '--procs', '2', '--out', a).status).toBe(0);
    expect(run('--players', 'written', '--deals', '5', '--out', b).status).toBe(0);
    expect(run('--players', players, '--deals', '12', '--out', b).text).toContain('--resume');
    expect(run('--players', players, '--deals', '12', '--out', b, '--resume').status).toBe(0);
    expect(outcome(b)).toEqual(outcome(a));
  });
  it('keeps the sealed deals shut', () => {
    expect(() => readSealed(false)).toThrow('--sealed');
    expect(run('--players', 'written', '--sealed', '--out', path.join(tmp, 'c.json')).text).toContain('--purpose');
  });
  it.runIf(process.platform === 'darwin')('bars a robot process from the sealed folder', async () => {
    writeFileSync(path.join(tmp, 'try.sh'), 'ls tools/solitaire/sealed/ >/dev/null 2>&1 && echo open || echo barred\ncat >/dev/null\n');
    const robot = new CommandPlayer('x', `read line; sh ${path.join(tmp, 'try.sh')}`, 5000);
    expect(await robot.ask('{}')).toEqual({ line: 'barred' });
    robot.close();
  });
});
