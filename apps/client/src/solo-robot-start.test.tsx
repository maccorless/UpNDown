import { recordCheatUse } from '@upndown/engine';
import { defaultMultiplayerSettings, defaultSolitaireSettings, normalSolitaireSettings, type CheatLimit, type GameState } from '@upndown/shared-types';
import { act, render, renderHook, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RobotAnswer, RobotQuestion, RobotStart } from './solo-robot.js';
import { newDailyGame, newSolitaireGame, SOLO_PLAYER_ID } from './solitaire-games.js';

vi.mock('socket.io-client', () => {
  const socket = { connected: false, id: 'socket-1', on: () => socket, off: () => socket, connect: () => socket, disconnect: () => socket, emit: () => socket };
  return { io: () => socket };
});

// The browser's worker, which only notes what it is told. A download is a message naming a file.
interface Fake { told: Array<RobotStart | RobotQuestion>; stopped: boolean; say: (answer: RobotAnswer) => void }
let workers: Fake[] = [];
const files = (): string[] => workers.flatMap((w) => w.told.flatMap((m) => ('file' in m ? [m.file] : [])));
const running = (): number => workers.filter((w) => !w.stopped).length;
const FILE = '/models/solo-brain.bin';

const cheats = (hint: CheatLimit) => ({ lookup: 'off', skip: 'off', trade: 'off', hint }) as const;
const game = (hint: CheatLimit, over = {}): GameState => newSolitaireGame({ ...normalSolitaireSettings, cheatLimits: cheats(hint), ...over });

beforeEach(() => {
  workers = [];
  vi.resetModules(); // each test starts with no worker running
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
  vi.stubGlobal('Worker', class {
    onmessage: ((e: { data: RobotAnswer }) => void) | null = null;
    private readonly me: Fake = { told: [], stopped: false, say: (data) => act(() => { this.onmessage?.({ data }); }) };
    constructor() { workers.push(this.me); }
    postMessage(message: RobotStart | RobotQuestion): void { this.me.told.push(message); }
    terminate(): void { this.me.stopped = true; }
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('downloading the solitaire robot when a game starts', () => {
  const play = async (first: GameState | null, run = 'run-1', strict = false) => {
    const { useHint, soloHint } = await import('./cheats.js');
    const { robotDownload } = await import('./solo-robot.js');
    const view = renderHook(({ state, runId }: { state: GameState | null; runId: string }) => useHint('board', state, runId), { initialProps: { state: first, runId: run }, ...(strict ? { wrapper: StrictMode } : {}) });
    return { show: (state: GameState | null, runId = run) => view.rerender({ state, runId }), soloHint, robotDownload };
  };

  it('starts with the game when hints are on, telling the worker nothing but which file', async () => {
    for (const hint of ['once', 'unlimited'] as const) {
      workers = []; vi.resetModules();
      await play(game(hint));
      expect(workers.map((w) => w.told)).toEqual([[{ file: FILE }]]);
    }
  });

  it('downloads nothing with no game, hints off, a single hint already used, the Daily Deal or other rules', async () => {
    const used = recordCheatUse(game('once'), SOLO_PLAYER_ID, 'hint');
    const others = [{ maxCardValue: 59 }, { minCardValue: 3 }, { handSize: 6 }, { handSize: 9 }, { wildCards: 1 }].map((over) => game('unlimited', over));
    for (const state of [null, game('off'), used, newDailyGame('2026-12-22'), ...others]) { vi.resetModules(); await play(state); }
    expect(workers).toHaveLength(0);
  });

  it('downloads the one file once for a hand of 8 and a hand of 7, and keeps it between them', async () => {
    const { show } = await play(game('unlimited', { handSize: 8 }));
    show(game('unlimited', { handSize: 7 }), 'run-2');
    expect(files()).toEqual([FILE]);
    expect(running()).toBe(1);
  });

  it('starts as soon as hints are switched on in the middle of a game', async () => {
    const off = game('off'), { show } = await play(off);
    expect(workers).toHaveLength(0);
    show({ ...off, settings: { ...off.settings, cheatLimits: cheats('unlimited') } });
    expect(files()).toEqual([FILE]);
  });

  it('downloads once, however often the game changes, a hint is asked for or a new game with these rules starts', async () => {
    const state = game('unlimited'), { show, soloHint } = await play(state, 'run-1', true);
    show(recordCheatUse(state, SOLO_PLAYER_ID, 'hint'));
    void soloHint(state, SOLO_PLAYER_ID); void soloHint(state, SOLO_PLAYER_ID);
    show(null); show(game('unlimited'), 'run-2');
    expect(files()).toEqual([FILE]);
    expect(workers[0]!.told).toHaveLength(3);
  });

  it('says nothing when the download fails, leaves it, and tries again at the next hint', async () => {
    const state = game('unlimited'), { show, soloHint, robotDownload } = await play(state);
    workers[0]!.say({ downloading: { percent: 10 } });
    workers[0]!.say({ failed: true });
    expect(robotDownload()).toBeNull();
    show(recordCheatUse(state, SOLO_PLAYER_ID, 'hint'));
    expect(files()).toEqual([FILE]);
    expect(running()).toBe(0);
    void soloHint(state, SOLO_PLAYER_ID);
    expect(files()).toEqual([FILE, FILE]);
    expect(running()).toBe(1);
  });

  it('starting a game does not fail when no worker can be made', async () => {
    vi.stubGlobal('Worker', class { constructor() { throw new Error('refused'); } });
    await expect(play(game('unlimited'))).resolves.toBeDefined();
  });

  it('lets go of the robot, even half downloaded, when a game with other rules starts, and ignores what it says after that', async () => {
    const { show, robotDownload } = await play(game('unlimited'));
    workers[0]!.say({ downloading: { percent: 10 } });
    show(game('unlimited', { handSize: 9 }), 'run-2');
    expect(running()).toBe(0);
    expect(robotDownload()).toBeNull();
    show(game('unlimited'), 'run-3');
    workers[0]!.say({ downloading: { percent: 20 } });
    workers[0]!.say({ failed: true });
    expect(robotDownload()).toBeNull();
    expect(workers).toHaveLength(2);
    expect(running()).toBe(1);
  });
});

describe('in the app', () => {
  beforeEach(() => { window.localStorage.clear(); window.history.replaceState(null, '', '/'); });
  const open = async (hint: CheatLimit, over = {}) => {
    window.localStorage.setItem('upndown.settings.v1', JSON.stringify({ solitaire: { ...defaultSolitaireSettings, ...normalSolitaireSettings, cheatLimits: cheats(hint), ...over }, multiplayer: defaultMultiplayerSettings }));
    const { App } = await import('./App.js');
    return render(<App />);
  };

  it('fetches nothing on the front page, the solitaire setup or in Settings, then downloads once a game starts, and again when it is resumed after a reload', async () => {
    const user = userEvent.setup();
    const page = await open('unlimited');
    await user.click(await screen.findByTestId('mode-solitaire'));
    await screen.findByTestId('start-solitaire');
    await user.click(screen.getAllByRole('button', { name: /settings/i })[0]!);
    await screen.findByRole('dialog');
    expect(workers).toHaveLength(0);
    page.unmount();

    const again = await open('unlimited');
    await user.click(await screen.findByTestId('mode-solitaire'));
    await user.click(await screen.findByTestId('start-solitaire'));
    expect(files()).toEqual([FILE]);
    await user.click(screen.getAllByTestId(/hand-card-/)[0]!);
    await user.click(screen.getByTestId('pile-0'));
    expect(files()).toEqual([FILE]);
    again.unmount();

    workers = []; vi.resetModules();
    await open('unlimited');
    await screen.findByTestId('continue-solitaire');
    expect(workers).toHaveLength(0);
    await user.click(screen.getByTestId('continue-solitaire'));
    await vi.waitFor(() => expect(files()).toEqual([FILE]));
  });

  it('downloads nothing for a game with hints off', async () => {
    const user = userEvent.setup();
    await open('off');
    await user.click(await screen.findByTestId('mode-solitaire'));
    await user.click(await screen.findByTestId('start-solitaire'));
    expect(screen.getAllByTestId(/hand-card-/)).toHaveLength(8);
    expect(workers).toHaveLength(0);
  });
});
