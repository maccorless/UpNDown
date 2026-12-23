import { buildDeck, chooseAction, createStartedGameState, isValidPlay, loadSoloBrain, observe, shuffle, soloBrainRank } from '@upndown/engine';
import { normalSolitaireSettings, type GameState } from '@upndown/shared-types';
import { act, renderHook } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tinyBrainFile } from '../../../packages/engine/test/tiny-brain.js';
import { describeHint, useHint, type HintView } from './cheats.js';
import type { RobotAnswer, RobotQuestion, RobotStart } from './solo-robot.js';

const net = loadSoloBrain(tinyBrainFile());
const deal = (over = {}): GameState => {
  const settings = { ...normalSolitaireSettings, ...over };
  return createStartedGameState({ gameId: 'SOLO01', hostId: 'solo', players: [{ id: 'solo', name: 'Me' }], settings, isSolitaire: true, deck: shuffle(buildDeck(settings)) });
};
const written = (state: GameState): HintView => describeHint(chooseAction(observe(state, 'solo')), state, 'solo');

// Stands in for the browser's worker: `reply` says what the robot's side does with a question.
let sent: RobotQuestion[] = [];
let files: string[] = [];
let made = 0;
let stopped = 0;
type Reply = (question: RobotQuestion, send: (answer: RobotAnswer) => void) => void;
const thinks: Reply = ({ id, view }, send) => send({ id, ranked: soloBrainRank(net, view, { width: 2 }) });
function withWorker(reply: Reply): void {
  vi.stubGlobal('Worker', class {
    onmessage: ((e: { data: RobotAnswer }) => void) | null = null;
    constructor() { made += 1; }
    postMessage(message: RobotStart | RobotQuestion): void {
      if ('file' in message) { files.push(message.file); expect(Object.keys(message)).toEqual(['file']); return; }
      sent.push(message);
      reply(message, (data) => { queueMicrotask(() => this.onmessage?.({ data })); });
    }
    terminate(): void { stopped += 1; }
  });
}

describe('the solitaire robot behind the hint', () => {
  let soloHint: typeof import('./cheats.js').soloHint;
  let waitMs = 0;
  beforeEach(async () => {
    sent = []; files = []; made = 0; stopped = 0;
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    vi.resetModules(); // each test starts with no worker running
    ({ soloHint } = await import('./cheats.js'));
    waitMs = (await import('./solo-robot.js')).ROBOT_WAIT_MS;
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('gives the robot\'s play in the usual words, with its reasons, from one worker', async () => {
    withWorker(thinks);
    const state = deal();
    const view = await soloHint(state, 'solo');
    const best = soloBrainRank(net, sent[0]!.view, { width: 2 })[0]!;
    expect(state.players[0]!.hand.find((c) => c.id === view.cardId)!.value).toBe(best.card);
    expect(view.pileId).toBe(best.pile);
    expect(view.text).toMatch(/^Hint: play \d+ on the (up|down) pile showing \d+\. Why: .*chance of winning after it at (about|under) \d+%\.$/);
    await soloHint(state, 'solo');
    expect(made).toBe(1);
    expect(files).toEqual(['/models/solo-brain.bin']);
    expect(fetch).not.toHaveBeenCalled();
  });

  // The owner's rule: nothing a person could not know may be used.
  it.each([7, 8])('sends only the pile tops, the hand and the set of unseen cards, and reshuffling the draw pile changes neither that nor the hint (a hand of %i)', async (handSize) => {
    withWorker(thinks);
    const state = deal({ handSize });
    const first = await soloHint(state, 'solo');
    const message = sent[0]!;
    expect(message.view.hand).toHaveLength(handSize);
    expect(message.view.unseen).toHaveLength(98 - handSize);
    expect(Object.keys(message).sort()).toEqual(['id', 'view']);
    expect(Object.keys(message.view).sort()).toEqual(['hand', 'tops', 'unseen']);
    expect(message.view.unseen).toEqual([...message.view.unseen].sort((a, b) => a - b));
    for (let n = 0; n < 3; n += 1) {
      const again = await soloHint({ ...state, drawPile: shuffle(state.drawPile) }, 'solo');
      expect(JSON.stringify(sent.at(-1)!.view)).toBe(JSON.stringify(message.view));
      expect(again).toEqual(first);
    }
  });

  it('is not asked in any other solitaire game', async () => {
    withWorker(thinks);
    for (const over of [{ maxCardValue: 59 }, { handSize: 6 }, { handSize: 9 }, { wildCards: 2 }]) {
      const state = deal(over);
      expect(await soloHint(state, 'solo')).toEqual(written(state));
    }
    expect(made).toBe(0);
  });

  it('falls back to the older hint when the file does not load, and tries again next time', async () => {
    withWorker((_q, send) => send({ failed: true }));
    const state = deal();
    expect(await soloHint(state, 'solo')).toEqual(written(state));
    expect(vi.mocked(fetch).mock.calls.map((c) => c[0])).toEqual(['/models/hint.json']);
    expect(stopped).toBe(1);
    await soloHint(state, 'solo');
    expect(made).toBe(2);
  });

  it('falls back when there are no workers, or one cannot be started', async () => {
    const state = deal();
    vi.stubGlobal('Worker', undefined);
    expect(await soloHint(state, 'solo')).toEqual(written(state));
    vi.stubGlobal('Worker', class { constructor() { throw new Error('refused'); } });
    expect(await soloHint(state, 'solo')).toEqual(written(state));
  });

  it('falls back on an answer that is not a legal play or not a number', async () => {
    const state = deal();
    let answer = { card: 1, pile: 0, value: 0.5 };
    withWorker(({ id }, send) => send({ id, ranked: [answer] }));
    expect(await soloHint(state, 'solo')).toEqual(written(state));
    answer = { card: state.players[0]!.hand[0]!.value, pile: 0, value: Number.NaN };
    expect(await soloHint(state, 'solo')).toEqual(written(state));
  });

  it('stops waiting after the time limit, keeps the worker, and ignores the late answer', async () => {
    vi.useFakeTimers();
    let late: (() => void) | null = null;
    withWorker((q, send) => { late = () => thinks(q, send); });
    const state = deal();
    const hint = soloHint(state, 'solo');
    await vi.advanceTimersByTimeAsync(waitMs);
    expect(await hint).toEqual(written(state));
    late!();
    withWorker(thinks);
    expect(stopped).toBe(0);
    void soloHint(state, 'solo');
    expect(made).toBe(1);
  });
});

describe('the robot\'s worker', () => {
  const start = async (file: ArrayBuffer | string, status = 200): Promise<RobotAnswer[]> => {
    const answers: RobotAnswer[] = [];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(file, { status })));
    vi.stubGlobal('postMessage', (m: RobotAnswer) => { answers.push(m); });
    vi.resetModules();
    await import('./solo-robot.worker.js');
    expect(fetch).not.toHaveBeenCalled();
    void askWorker({ file: '/models/some.bin' });
    return answers;
  };
  const askWorker = (message: RobotStart | RobotQuestion): Promise<void> => (self.onmessage as unknown as (e: { data: RobotStart | RobotQuestion }) => Promise<void>)({ data: message });
  afterEach(() => { self.onmessage = null; vi.unstubAllGlobals(); });

  it('fetches the file it is named, once, and answers each question', async () => {
    const answers = await start(tinyBrainFile());
    const view = { tops: [40, 50, 60, 70] as const, hand: [41, 55], unseen: [80, 81] };
    await askWorker({ id: 1, view });
    await askWorker({ id: 2, view });
    expect(answers).toEqual([{ downloading: null }, ...[1, 2].map((id) => ({ id, ranked: soloBrainRank(net, view) }))]);
    expect(vi.mocked(fetch).mock.calls.map((c) => c[0])).toEqual(['/models/some.bin']);
  });

  // Sends the file in two halves with a pause between them.
  const slowly = async (pauseMs: number, headers: Record<string, string>): Promise<RobotAnswer[]> => {
    const file = new Uint8Array(tinyBrainFile());
    const half = file.length / 2;
    const body = new ReadableStream<Uint8Array>({
      async start(out) {
        out.enqueue(file.slice(0, half));
        await new Promise((resolve) => { setTimeout(resolve, pauseMs); });
        out.enqueue(file.slice(half));
        out.close();
      }
    });
    const answers: RobotAnswer[] = [];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { headers: { 'content-length': String(file.length), ...headers } })));
    vi.stubGlobal('postMessage', (m: RobotAnswer) => { answers.push(m); });
    vi.resetModules();
    await import('./solo-robot.worker.js');
    void askWorker({ file: '/models/some.bin' });
    await vi.waitFor(() => expect(answers.at(-1)).toEqual({ downloading: null }), { timeout: 5000 });
    return answers;
  };

  it('reports a download that takes a while, and not one that is over at once (a cached file)', async () => {
    expect(await slowly(600, {})).toEqual([{ downloading: { percent: 50 } }, { downloading: { percent: 100 } }, { downloading: null }]);
    expect(await slowly(0, {})).toEqual([{ downloading: null }]);
  });

  it('gives no percentage when the size of the file is not known', async () => {
    expect(await slowly(600, { 'content-encoding': 'br' })).toEqual([{ downloading: { percent: null } }, { downloading: null }]);
  });

  it('says so when the file is missing or is not a robot (the server sends the page for an unknown path)', async () => {
    for (const [file, status] of [['gone', 404], ['<!doctype html><html><body>UpNDown</body></html>', 200]] as const) {
      const answers = await start(file, status);
      await vi.waitFor(() => expect(answers).toEqual([{ failed: true }]));
    }
  });

  // public/models/solo-brain.bin is a link to the engine's file, as hint.json is. Any robot of the same format will do.
  it('can read the file the site ships', () => {
    const shipped = readFileSync('public/models/solo-brain.bin');
    const state = deal();
    const real = loadSoloBrain(shipped.buffer.slice(shipped.byteOffset, shipped.byteOffset + shipped.byteLength) as ArrayBuffer);
    const best = soloBrainRank(real, { tops: [1, 1, 100, 100], hand: state.players[0]!.hand.map((c) => c.value), unseen: state.drawPile.map((c) => c.value) }, { width: 0 })[0]!;
    expect(isValidPlay({ id: 'c', value: best.card }, state.foundationPiles[best.pile]!)).toBe(true);
  });
});

describe('the hint on screen', () => {
  it('never shows a hint that was still being worked out when the game moved on', async () => {
    const { result, rerender } = renderHook(({ board }) => useHint(board), { initialProps: { board: 'a' } });
    await act(() => result.current.showHint(Promise.resolve({ text: 'first' })));
    expect(result.current.hint?.text).toBe('first');
    let finish: (hint: HintView) => void = () => {};
    const slow = result.current.showHint(new Promise<HintView>((resolve) => { finish = resolve; }));
    rerender({ board: 'b' });
    expect(result.current.hint).toBeNull();
    await act(async () => { finish({ text: 'late' }); await slow; });
    expect(result.current.hint).toBeNull();
  });
});
