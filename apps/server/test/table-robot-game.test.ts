import type { AddressInfo } from 'node:net';
import { chooseAction, observe } from '@upndown/engine';
import { defaultMultiplayerSettings, type GameState, type MultiplayerSettings } from '@upndown/shared-types';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { GameManager, type StoredRoom } from '../src/game-manager.js';
import { createRealtimeServer } from '../src/index.js';
import { MemoryGameStore } from '../src/live/game-store.js';
import type { TableLog, TableRobot, TableRobotAction, View } from '../src/table-robot/index.js';
import { FakeLock } from './helpers/fake-lock.js';
import { assertOwnView } from './helpers/table-robot.js';

type Answer = (view: View) => TableRobotAction | null | Promise<TableRobotAction | null>;
// A table robot that says what a test wants, and keeps what it was told.
const fake = (answer: Answer) => {
  const views: View[] = [];
  let warmed = 0;
  const robot: TableRobot = { warm: () => { warmed += 1; }, choose: async (view) => { views.push(structuredClone(view)); return answer(view); }, stop: () => undefined };
  return { robot, views, warmed: () => warmed };
};
const settings: MultiplayerSettings = { ...defaultMultiplayerSettings, maxPlayers: 2, allowUndo: true };
type Internals = { rooms: Map<string, { gameState: GameState; robotLog: TableLog | null }> };

const table = (tableRobot: TableRobot | null, over: Partial<MultiplayerSettings> = {}, robots = 1) => {
  const manager = new GameManager({ tableRobot });
  const { gameId } = manager.createGame('h', { playerName: 'Hana', settings: { ...settings, maxPlayers: 6, ...over }, isSolitaire: false });
  for (let i = 0; i < robots; i += 1) manager.addRobot('h', gameId);
  manager.startGame('h', gameId);
  manager.syncRobotReactions(gameId);
  return { manager, gameId, room: () => (manager as unknown as Internals).rooms.get(gameId)!, state: () => manager.peekState(gameId)! };
};
type Table = ReturnType<typeof table>;

// The person plays by the written strategy.
const personActs = (t: Table): string => {
  const action = chooseAction(observe(t.state(), 'h'));
  if (action.type === 'play') t.manager.playCard('h', { gameId: t.gameId, cardId: action.cardId, pileId: action.pileId });
  else if (action.type === 'skip') t.manager.skip('h', { gameId: t.gameId });
  else if (action.type === 'trade') t.manager.trade('h', { gameId: t.gameId, cardId: action.cardId });
  else t.manager.endTurn('h', t.gameId);
  t.manager.syncRobotReactions(t.gameId);
  return action.type;
};
const toRobotsTurn = (t: Table): void => { for (let n = 0; n < 30 && !t.manager.robotToAct(t.gameId); n += 1) personActs(t); };
// Moves by the written strategy, but as a table robot would say it.
const byRule = (t: () => Table): Answer => () => {
  const state = t().state();
  const me = state.players[state.currentPlayerIndex]!;
  const action = chooseAction(observe(state, me.id));
  const valueOf = (id: string): number => me.hand.find((c) => c.id === id)!.value;
  return action.type === 'play' ? { type: 'play', card: valueOf(action.cardId), pile: action.pileId } : action.type === 'trade' ? { type: 'trade', card: valueOf(action.cardId) } : action.type === 'skip' ? { type: 'skip' } : { type: 'end' };
};
const cheats = (skip: 'off' | 'once' | 'unlimited', trade: 'off' | 'once' | 'unlimited') => ({ cheatLimits: { ...defaultMultiplayerSettings.cheatLimits!, skip, trade } });

describe('a table of two with the table robot (rules)', () => {
  it('asks it at every robot step of a game, telling only what its seat could know', async () => {
    let games = 0;
    let trades = 0;
    const rules: Partial<MultiplayerSettings>[] = [{}, {}, {}, { wildCards: 4, ...cheats('unlimited', 'unlimited') }, { wildCards: 2, ...cheats('once', 'once') }, cheats('off', 'unlimited')];
    for (const over of rules) {
      const holder: { t?: Table } = {};
      // By the rule, but it trades its first card whenever it may, which the rule seldom does.
      const f = fake((view) => {
        const seen = observe(holder.t!.state(), holder.t!.state().players[view.me]!.id);
        return seen.canTrade ? { type: 'trade', card: view.hand[0]! } : byRule(() => holder.t!)(view);
      });
      const t = table(f.robot, over);
      holder.t = t;
      expect(f.warmed()).toBe(1);
      const played: number[] = [0]; // a wild card says nothing by its number
      const away: number[] = [];
      let undone = 0;
      while (t.state().gamePhase === 'playing') {
        const tops = t.state().foundationPiles.map((p) => p.topCard.value);
        const due = t.manager.robotToAct(t.gameId);
        if (due) {
          const move = await t.manager.askTableRobot(t.gameId, due.turnKey)!;
          assertOwnView(f.views.at(-1)!, t.state(), played, away);
          if (move?.type === 'trade') { away.push(move.card); trades += 1; }
          expect(t.manager.robotStep(t.gameId, due.turnKey, move)).toMatchObject({ step: move!.type === 'end' ? 'endTurn' : move!.type });
          t.manager.syncRobotReactions(t.gameId);
        } else {
          const did = personActs(t);
          if (did === 'play' && undone < 3 && t.state().gamePhase === 'playing' && t.state().players[t.state().currentPlayerIndex]!.id === 'h' && t.state().cardsPlayedThisTurn > 0) {
            t.manager.undoLastPlay('h', t.gameId); // the history must follow undo
            undone += 1;
          }
        }
        t.state().foundationPiles.forEach((p, i) => { if (p.topCard.value !== tops[i] && p.topCard.value > 1 && p.topCard.value < 100) played.push(p.topCard.value); });
        if (t.state().gamePhase === 'playing') expect(t.room().robotLog).not.toBeNull();
      }
      expect(f.views.length).toBeGreaterThan(5);
      if (over === rules[0]) expect(undone).toBeGreaterThan(0);
      expect(t.room().robotLog).toBeNull(); // a finished game keeps none
      games += 1;
    }
    expect(games).toBe(6);
    expect(trades).toBeGreaterThan(10);
  });

  it('skips, trades and plays a wild card when the table robot says so', () => {
    const at = (over: Partial<MultiplayerSettings>, fits: (t: Table) => boolean): Table => {
      for (let n = 0; n < 5000; n += 1) { const t = table(fake(() => null).robot, over); toRobotsTurn(t); if (t.manager.robotToAct(t.gameId) && fits(t)) return t; }
      throw new Error('no such deal');
    };
    const robotOf = (t: Table) => t.state().players.find((p) => p.robot)!;
    let rows = 0;
    const step = (t: Table, move: TableRobotAction) => { rows = t.room().robotLog!.rows.length; return t.manager.robotStep(t.gameId, t.manager.robotToAct(t.gameId)!.turnKey, move); };
    const added = (t: Table) => t.room().robotLog!.rows.length - rows;

    const skipping = at(cheats('once', 'off'), () => true);
    expect(step(skipping, { type: 'skip' })).toMatchObject({ step: 'skip' });
    expect(skipping.state().players[skipping.state().currentPlayerIndex]!.id).toBe('h');
    expect(added(skipping)).toBe(1);

    const trading = at(cheats('off', 'once'), () => true);
    const given = robotOf(trading).hand[3]!;
    expect(step(trading, { type: 'trade', card: given.value })).toMatchObject({ step: 'trade' });
    expect(robotOf(trading).hand.map((c) => c.id)).not.toContain(given.id);
    expect(robotOf(trading).hand).toHaveLength(7);
    expect(added(trading)).toBe(1);

    const wild = at({ wildCards: 4 }, (t) => t.state().foundationPiles[2]!.topCard.value <= 90 && robotOf(t).hand.filter((c) => c.wild).length > 1);
    const before = robotOf(wild).hand.filter((c) => c.wild).length;
    expect(step(wild, { type: 'play', card: 0, pile: 2 })).toMatchObject({ step: 'play', special: { pileId: 2 } });
    expect(robotOf(wild).hand.filter((c) => c.wild)).toHaveLength(before - 1);
    expect(added(wild)).toBe(1);
    expect(wild.manager.tableRobotView(wild.gameId, wild.manager.robotToAct(wild.gameId)!.turnKey)!.hand.filter((c) => c === 0)).toHaveLength(before - 1);
  });

  it('sees the marks as they stand, a person\'s own included', () => {
    const f = fake(() => null);
    const t = table(f.robot);
    toRobotsTurn(t);
    const key = t.manager.robotToAct(t.gameId)!.turnKey;
    t.manager.setReaction(t.gameId, 'h', 2, 'love');
    expect(t.manager.tableRobotView(t.gameId, key)!.public.past.at(-1)!.marks[0]).toEqual([0, 0, 2, 0]);
    t.manager.setReaction(t.gameId, 'h', 2, null);
    expect(t.manager.tableRobotView(t.gameId, key)!.public.past.at(-1)!.marks[0]).toEqual([0, 0, 0, 0]);
  });

  it('is not asked, and no history is kept, at other tables or when switched off', () => {
    const f = fake(() => null);
    for (const t of [table(f.robot, { handSize: 6 }), table(f.robot, { silentTable: true }), table(f.robot, {}, 2), table(null)]) {
      expect(t.room().robotLog).toBeNull();
      toRobotsTurn(t);
      const { turnKey } = t.manager.robotToAct(t.gameId)!;
      expect(t.manager.askTableRobot(t.gameId, turnKey)).toBeUndefined();
      expect(t.manager.robotStep(t.gameId, turnKey)).not.toBeNull(); // the older robot plays
    }
    expect(f.views).toEqual([]);
  });

  it.each([[2, { wildCards: 2 }], [3, { handSize: 6, minCardsPerTurn: 3 }], [5, { wildCards: 4, ...cheats('unlimited', 'unlimited') }]] as [number, Partial<MultiplayerSettings>][])('is asked at every step of a game by %i robots and a person, telling only what the seat could know', async (robots, over) => {
    let t: Table;
    const f = fake(byRule(() => t));
    t = table(f.robot, over, robots);
    expect(f.warmed()).toBe(1);
    const played: number[] = [0]; // a wild card says nothing by its number
    const away = new Map<number, number[]>();
    let steps = 0;
    for (let n = 0; n < 1500 && t.state().gamePhase === 'playing'; n += 1) {
      const due = t.manager.robotToAct(t.gameId);
      const before = t.state();
      if (due) {
        const wanted = await t.manager.askTableRobot(t.gameId, due.turnKey);
        expect(wanted).toBeTruthy();
        const view = f.views[f.views.length - 1]!;
        assertOwnView(view, before, played, away.get(view.me));
        expect(view.public.people).toEqual(before.players.map((p) => !p.robot));
        if (wanted!.type === 'trade') away.set(view.me, [...(away.get(view.me) ?? []), wanted!.card]);
        if (wanted!.type === 'play') played.push(wanted!.card);
        expect(t.manager.robotStep(t.gameId, due.turnKey, wanted)).not.toBeNull();
        t.manager.syncRobotReactions(t.gameId);
        steps += 1;
      } else personActs(t);
      played.push(...t.state().foundationPiles.map((p) => p.topCard.value), ...(t.state().turnPlays ?? []).map((c) => c.value));
    }
    expect(t.state().gamePhase).not.toBe('playing');
    expect(steps).toBeGreaterThan(10);
  });

  it('plays the older robot\'s move when there is no answer, a refused move, a card it does not hold, or a failure', async () => {
    const answers: Answer[] = [() => null, () => ({ type: 'play', card: 1000, pile: 0 }), () => ({ type: 'end' }), () => ({ type: 'skip' }), () => { throw new Error('broken'); }];
    for (const answer of answers) {
      const t = table(fake(answer).robot);
      toRobotsTurn(t);
      const { turnKey } = t.manager.robotToAct(t.gameId)!;
      const move = await t.manager.askTableRobot(t.gameId, turnKey)!;
      expect(t.manager.robotStep(t.gameId, turnKey, move)).toMatchObject({ step: 'play' });
    }
  });

  it('does nothing with an answer for a moment that has passed', async () => {
    const passed: ((t: Table) => void)[] = [
      (t) => { t.manager.endGame('h', t.gameId); },
      (t) => { t.manager.endGame('h', t.gameId); t.manager.startGame('h', t.gameId); toRobotsTurn(t); },
      (t) => { t.manager.robotStep(t.gameId, t.manager.robotToAct(t.gameId)!.turnKey); },
      (t) => { t.manager.markDisconnected('h'); },
      (t) => { // someone is let in: the answer was thought out for a table of two
        const { token } = t.manager.createInvite('h', t.gameId);
        const { requestId } = t.manager.requestJoin('n', { gameId: t.gameId, inviteToken: token, playerName: 'Nia' });
        t.manager.resolveJoin('h', { gameId: t.gameId, requestId, approve: true });
      }
    ];
    for (const change of passed) {
      const t = table(fake(() => null).robot);
      toRobotsTurn(t);
      const me = t.state().players.find((p) => p.robot)!;
      const { turnKey } = t.manager.robotToAct(t.gameId)!;
      const thinking = t.manager.askTableRobot(t.gameId, turnKey)!;
      change(t);
      await thinking;
      const before = structuredClone(t.state());
      expect(t.manager.robotStep(t.gameId, turnKey, { type: 'play', card: me.hand[0]!.value, pile: 0 })).toBeNull();
      expect(t.state()).toEqual(before);
    }
  });

  it('drops a saved history that an older server made false by an undo, though every count agrees', () => {
    let tried = 0;
    for (let n = 0; n < 200 && tried < 3; n += 1) {
      const f = fake(() => null);
      const t = table(f.robot);
      if (t.manager.robotToAct(t.gameId)) continue;
      const me = t.state().players.find((p) => p.id === 'h')!;
      const [a, b] = me.hand as [GameState['drawPile'][number], GameState['drawPile'][number]];
      t.manager.playCard('h', { gameId: t.gameId, cardId: a.id, pileId: 0 });
      const saved = JSON.parse(JSON.stringify(t.manager.exportRoom(t.gameId))) as StoredRoom;
      // The older server: takes A back, plays B on the same pile, and leaves the history column as it was.
      t.manager.undoLastPlay('h', t.gameId);
      t.manager.playCard('h', { gameId: t.gameId, cardId: b.id, pileId: 0 });
      const later = JSON.parse(JSON.stringify(t.manager.exportRoom(t.gameId))) as StoredRoom;
      const logAfter = (stored: StoredRoom) => {
        const manager = new GameManager({ tableRobot: f.robot });
        manager.importRoom(stored);
        return (manager as unknown as Internals).rooms.get(t.gameId)!.robotLog;
      };
      expect(logAfter(structuredClone(later))).not.toBeNull();
      expect(logAfter({ ...later, robotLog: saved.robotLog })).toBeNull();
      tried += 1;
    }
    expect(tried).toBe(3);
  });

  it('goes on after a restart with its history, and leaves a game saved without one to the older robot', () => {
    const f = fake(() => null);
    const t = table(f.robot);
    toRobotsTurn(t);
    const { turnKey } = t.manager.robotToAct(t.gameId)!;
    const view = t.manager.tableRobotView(t.gameId, turnKey)!;
    const saved = JSON.parse(JSON.stringify(t.manager.exportRoom(t.gameId))) as StoredRoom;
    const back = (stored: StoredRoom, tableRobot: TableRobot | null = f.robot) => {
      const manager = new GameManager({ tableRobot });
      manager.importRoom(structuredClone(stored));
      manager.rejoinPlayer(t.gameId, 'h', 'h2', t.manager.getRejoinToken(t.gameId, 'h'));
      manager.syncRobotReactions(t.gameId);
      return manager;
    };
    expect(back(saved).tableRobotView(t.gameId, turnKey)).toEqual(view);
    const without = structuredClone(saved);
    delete without.robotLog;
    for (const manager of [back(without), back({ ...saved, robotLog: { rows: 'damaged' } }), back({ ...saved, robotLog: { ...(saved.robotLog as TableLog), run: 'another' } }), back(saved, null)]) {
      expect(manager.tableRobotView(t.gameId, turnKey)).toBeNull();
      expect(manager.robotStep(t.gameId, turnKey)).toMatchObject({ step: 'play' });
    }
  });
});

describe('a table of two with the table robot (over sockets)', () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => { for (const close of closers.splice(0).reverse()) await close(); });

  const serve = async (tableRobot: TableRobot, live?: Parameters<typeof createRealtimeServer>[3], { robotDelayMs = 1, maxPlayers = 2 } = {}) => {
    process.env.ALLOWED_ORIGINS = 'http://localhost:5173';
    const server = createRealtimeServer(0, undefined, { robotDelayMs, tableRobot }, live);
    server.start();
    closers.push(() => server.stop().catch(() => undefined)); // closing the sockets may already have closed it
    await new Promise<void>((resolve) => { if (server.httpServer.listening) resolve(); else server.httpServer.once('listening', () => resolve()); });
    const socket: Socket = connect(`http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`, { transports: ['websocket'], forceNew: true });
    closers.push(async () => { socket.disconnect(); });
    await new Promise<void>((resolve) => { socket.once('connect', () => resolve()); });
    const ask = <T>(event: string, payload: object) => new Promise<T>((resolve, reject) => { socket.emit(event, payload, (r: { ok: boolean; data?: T; error?: string }) => { if (r.ok) resolve(r.data as T); else reject(new Error(r.error)); }); });
    const { gameState } = await ask<{ gameState: GameState }>('game:create', { playerName: 'Hana', settings: { ...settings, maxPlayers }, isSolitaire: false });
    const gameId = gameState.gameId;
    await ask('game:addRobot', { gameId });
    await ask('game:start', { gameId });
    const act = async (): Promise<void> => {
      const action = chooseAction(observe(server.manager.peekState(gameId)!, socket.id!));
      if (action.type === 'play') await ask('game:playCard', { gameId, cardId: action.cardId, pileId: action.pileId });
      else await ask('game:endTurn', { gameId });
    };
    const state = () => server.manager.peekState(gameId)!;
    const mine = () => state().players[state().currentPlayerIndex]?.id === socket.id;
    const untilRobot = async () => { for (let n = 0; n < 30 && mine(); n += 1) await act(); };
    return { server, socket, ask, gameId, state, mine, act, untilRobot };
  };

  it('keeps the game going when the robot has no answer or fails, and never sends the history to a client', async () => {
    let n = 0;
    const f = fake(async () => { n += 1; await new Promise((r) => { setTimeout(r, 5); }); if (n % 2) throw new Error('broken'); return null; });
    const s = await serve(f.robot);
    const sent: string[] = [];
    s.socket.onAny((event, ...args) => { sent.push(JSON.stringify([event, args])); });
    await s.untilRobot();
    await expect.poll(() => s.mine() || s.state().gamePhase !== 'playing', { timeout: 5_000 }).toBe(true);
    expect(n).toBeGreaterThan(1);
    expect(sent.length).toBeGreaterThan(3);
    for (const text of sent) expect(text).not.toMatch(/robotLog|"rows"|"drew"/);
  });

  it('thinks once per step, and an answer after the host has ended the game does nothing', async () => {
    const waiting: ((a: null) => void)[] = [];
    const f = fake(() => new Promise((resolve) => { waiting.push(resolve); }));
    const s = await serve(f.robot);
    await s.untilRobot();
    await expect.poll(() => waiting.length, { timeout: 5_000 }).toBe(1);
    // Something that sends the table again while it thinks must not make it think, or act, twice.
    await s.ask('game:setReaction', { gameId: s.gameId, pileId: 0, reactionType: 'like' });
    await s.ask('game:setAutoMark', { gameId: s.gameId, levels: ['like'] });
    await new Promise((r) => { setTimeout(r, 50); });
    expect(waiting).toHaveLength(1);
    await s.ask('game:endGame', { gameId: s.gameId });
    waiting[0]!(null);
    await new Promise((r) => { setTimeout(r, 50); });
    expect(s.state().gamePhase).toBe('lobby');
    // The next game under the same code is not held up by it.
    await s.ask('game:start', { gameId: s.gameId });
    await s.untilRobot();
    await expect.poll(() => waiting.length, { timeout: 5_000 }).toBe(2);
    waiting[1]!(null);
    await expect.poll(() => waiting.length, { timeout: 5_000 }).toBe(3);
  });

  it('takes its turn when the person drops while it thinks and comes back after the answer', async () => {
    const waiting: ((a: null) => void)[] = [];
    const s = await serve(fake(() => new Promise((resolve) => { waiting.push(resolve); })).robot);
    await s.untilRobot();
    await expect.poll(() => waiting.length, { timeout: 5_000 }).toBe(1);
    const previousPlayerId = s.socket.id!;
    const rejoinToken = s.server.manager.getRejoinToken(s.gameId, previousPlayerId);
    s.socket.disconnect();
    await expect.poll(() => s.server.manager.hasConnectedHuman(s.gameId), { timeout: 5_000 }).toBe(false);
    waiting[0]!(null);
    await new Promise((r) => { setTimeout(r, 30); });
    s.socket.connect();
    await new Promise<void>((resolve) => { s.socket.once('connect', () => resolve()); });
    await s.ask('game:rejoin', { gameId: s.gameId, previousPlayerId, rejoinToken });
    await expect.poll(() => waiting.length, { timeout: 5_000 }).toBe(2);
  });

  it('plans the step again when someone is let in while it thinks, and drops the answer for two', async () => {
    const waiting: ((a: TableRobotAction | null) => void)[] = [];
    const s = await serve(fake(() => new Promise((resolve) => { waiting.push(resolve); })).robot, undefined, { maxPlayers: 3 });
    await s.untilRobot();
    await expect.poll(() => waiting.length, { timeout: 5_000 }).toBe(1);
    const robot = s.state().players.find((p) => p.robot)!;
    const { token } = s.server.manager.createInvite(s.socket.id!, s.gameId);
    const { requestId } = s.server.manager.requestJoin('n', { gameId: s.gameId, inviteToken: token, playerName: 'Nia' });
    await s.ask('game:resolveJoin', { gameId: s.gameId, requestId, approve: true });
    expect(s.state().players).toHaveLength(3);
    // Without waiting for the first answer, the older robot takes the whole turn.
    const robotsTurn = () => s.state().players[s.state().currentPlayerIndex]!.id === robot.id;
    await expect.poll(robotsTurn, { timeout: 5_000 }).toBe(false);
    const before = structuredClone(s.state());
    waiting[0]!({ type: 'play', card: robot.hand[0]!.value, pile: 0 });
    await new Promise((r) => { setTimeout(r, 50); });
    expect(s.state()).toEqual(before);
    expect(waiting).toHaveLength(1);
  });

  it('asks nothing more once the server is stopping, however long the last save takes', async () => {
    // Two ways to get there: the robot's step was already planned, or a person ends their turn while the server waits.
    for (const planned of [true, false]) {
      const f = fake(() => null);
      const lock = new FakeLock();
      const s = await serve(f.robot, { store: new MemoryGameStore(), lock, intervalMs: 10_000, retryMs: 10 }, { robotDelayMs: 60 });
      let letGo = (): void => undefined;
      let releasing = false;
      const held = new Promise<void>((resolve) => { letGo = resolve; });
      lock.release = () => { releasing = true; return held; };
      closers.push(async () => { letGo(); }); // also when a check below fails
      while (s.mine() && (planned || s.state().cardsPlayedThisTurn < 2)) await s.act();
      if (!planned && !s.mine()) throw new Error('the person\'s turn ended too early for this test');
      const asked = f.views.length;
      const stopping = s.server.stop().catch(() => undefined);
      await expect.poll(() => releasing, { timeout: 5_000 }).toBe(true);
      if (!planned) await s.untilRobot();
      expect(s.mine()).toBe(false);
      await new Promise((r) => { setTimeout(r, 200); });
      expect(f.views.length).toBe(asked);
      letGo();
      await stopping;
    }
  });

  it('saves the history with the game', async () => {
    const store = new MemoryGameStore();
    const s = await serve(fake(() => new Promise(() => undefined)).robot, { store, lock: new FakeLock(), intervalMs: 10, retryMs: 10 });
    await s.untilRobot();
    await expect.poll(() => (store.rows.get(s.gameId)?.room.robotLog as TableLog | undefined)?.rows.length ?? 0, { timeout: 5_000 }).toBeGreaterThan(2);
  });
});
