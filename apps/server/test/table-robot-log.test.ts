import { readFileSync } from 'node:fs';
import { buildDeck, shuffle } from '@upndown/engine';
import { defaultMultiplayerSettings, type GameSettings, type GameState } from '@upndown/shared-types';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDeed, readLog, startLog, tableRobotFits, undoDeed, viewOf, type TableLog } from '../src/table-robot/index.js';
import { Net } from '../src/table-robot/net.js';
import { Robot } from '../src/table-robot/robot.js';
import { assertOwnView, boardOf, doMove, fixtureGames, lockHidden, seedOf, startOf } from './helpers/table-robot.js';

const modelFile = new URL('../../../packages/engine/models/table-two.bin', import.meta.url);
let net: Net;
beforeAll(() => { net = new Net(readFileSync(modelFile)); });

describe('which tables the table robot plays at', () => {
  const at = (settings: Partial<GameSettings>, seats = 2): GameState => {
    const state = startOf({ people: Array.from({ length: seats }, (_, i) => i === 0), deck: buildDeck(defaultMultiplayerSettings).map((c) => c.value) });
    return { ...state, settings: { ...state.settings, ...settings } };
  };
  it('plays at the standard table of two, with or without marks used, undo or information cheats', () => {
    expect(tableRobotFits(at({}))).toBe(true);
    expect(tableRobotFits(at({ cheatLimits: { ...defaultMultiplayerSettings.cheatLimits!, skip: 'off', trade: 'off', hint: 'unlimited', lookup: 'once' } }))).toBe(true);
  });
  const limits = (over: object) => ({ cheatLimits: { ...defaultMultiplayerSettings.cheatLimits!, skip: 'off' as const, trade: 'off' as const, ...over } });
  it.each<[string, Partial<GameSettings>, number?]>([
    ['three players', {}, 3], ['a lowest card of 3', { minCardValue: 3 }], ['a highest card of 98', { maxCardValue: 98 }], ['a hand of 6', { handSize: 6 }], ['a hand of 8', { handSize: 8 }],
    ['three cards a turn', { minCardsPerTurn: 3 }], ['refill after each card', { autoRefillHand: true }], ['a wild card', { wildCards: 1 }], ['a silent table', { silentTable: true }],
    ['Skip once', limits({ skip: 'once' })], ['Skip unlimited', limits({ skip: 'unlimited' })], ['Trade once', limits({ trade: 'once' })], ['Trade unlimited', limits({ trade: 'unlimited' })]
  ])('leaves %s to the older robot', (_name, settings, seats) => {
    expect(tableRobotFits(at(settings, seats))).toBe(false);
  });
});

describe('the table robot from a history kept by the server', () => {
  // The moves were chosen by the Rust version, which the version in tools/tables/site equals move for move.
  it('chooses the same moves as the version it was ported from, with a history that reads no hidden card', () => {
    let compared = 0;
    for (const game of fixtureGames()) {
      // Both seats are recorded so that both players' moves can be checked; each keeps its own way of marking.
      const real = startOf(game);
      const recorded = (s: GameState): GameState => lockHidden({ ...s, players: s.players.map((p) => ({ ...p, robot: true })) });
      let state = real;
      const log = startLog(recorded(state), 'run', {});
      game.moves.forEach(({ seed, move, marks }, n) => {
        const seat = state.currentPlayerIndex;
        if (n % 9 === 0) {
          const view = viewOf(log, state, seat, 'run', boardOf(marks))!;
          const { action } = new Robot(net).choose(view, seedOf(seed));
          expect(action.type === 'play' ? `P${action.card}:${action.pile}` : 'E').toBe(move);
          compared += 1;
        }
        const { deed, after } = doMove(state, move);
        if (after.gamePhase === 'playing') expect(addDeed(log, recorded(state), deed, recorded(after), boardOf(marks))).toBe(true);
        state = after;
      });
    }
    expect(compared).toBeGreaterThan(25);
  }, 60_000);

  // Plays a fixture game up to move `n`, telling the history through locked states.
  const play = (n: number, game = fixtureGames().find((g) => g.people.includes(false))!) => {
    let state = startOf(game);
    const log = startLog(lockHidden(state), 'run', {});
    const played: number[] = [];
    let marks = boardOf(game.moves[0]!.marks);
    for (const m of game.moves.slice(0, n)) {
      marks = boardOf(m.marks);
      const { deed, after } = doMove(state, m.move);
      if (deed.type === 'play') played.push(deed.card);
      expect(addDeed(log, lockHidden(state), deed, lockHidden(after), marks)).toBe(true);
      state = after;
    }
    return { state, log, played, marks, seat: state.players.findIndex((p) => p.robot) };
  };

  it('knows only its own cards and what the table saw; a cheating copy is caught', () => {
    const { state, log, played, marks, seat } = play(40);
    const view = viewOf(log, lockHidden(state), seat, 'run', marks)!;
    expect(() => assertOwnView(view, state, played)).not.toThrow();
    // The controls: the same checks fail as soon as a hidden card gets in, whichever way.
    const partner = state.players[1 - seat]!.hand.map((c) => c.value);
    expect(() => startLog(lockHidden({ ...state, players: state.players.map((p) => ({ ...p, robot: !p.robot })) }), 'run', {})).not.toThrow();
    expect(() => startLog({ ...lockHidden(state), players: lockHidden(state).players.map((p) => ({ ...p, robot: true })) }, 'run', {})).toThrow('a hidden card was read');
    expect(() => assertOwnView({ ...view, hand: partner.sort((a, b) => a - b) }, state, played)).toThrow('another hand');
    expect(() => assertOwnView({ ...view, mine: [...view.mine, { at: 1, drew: [partner[0]!], gave: null }] }, state, played)).toThrow('hidden card');
    expect(() => assertOwnView({ ...view, partner } as typeof view, state, played)).toThrow('not allowed');
  });

  it('is told the same whatever the hidden cards are', () => {
    const { state, log, marks, seat } = play(30);
    const hidden = shuffle([...state.players[1 - seat]!.hand, ...state.drawPile]);
    const held = state.players[1 - seat]!.hand.length;
    const other: GameState = { ...state, players: state.players.map((p, i) => (i === seat ? p : { ...p, hand: hidden.slice(0, held) })), drawPile: hidden.slice(held) };
    expect(viewOf(log, other, seat, 'run', marks)).toEqual(viewOf(log, state, seat, 'run', marks));
  });

  it('forgets a play that is undone', () => {
    const game = fixtureGames().find((g) => g.people[0] && !g.people[1])!;
    const n = game.moves.findIndex((m) => m.move === 'E') - 1;
    const { state, log, marks, seat } = play(n, game);
    const before = structuredClone(log);
    const { deed, after } = doMove(state, game.moves[n]!.move);
    expect(addDeed(log, state, deed, after, marks)).toBe(true);
    expect(undoDeed(log, state)).toBe(true);
    expect(viewOf(log, state, seat, 'run', marks)).toEqual(viewOf(before, state, seat, 'run', marks));
    expect(undoDeed(startLog(state, 'run', {}), state)).toBe(false);
  });

  it('is saved and read back the same, small, and refused when it does not tell this game', () => {
    const { state, log, marks, seat } = play(60);
    const text = JSON.stringify(log);
    expect(text.length).toBeLessThan(4_000);
    const back = readLog(JSON.parse(text), state, 'run')!;
    const view = viewOf(back, state, seat, 'run', marks);
    expect(view).toEqual(viewOf(log, state, seat, 'run', marks));
    expect(view).not.toBeNull();
    expect(viewOf(back, state, seat, 'another run', marks)).toBeNull();
    // A game that went on while an older server left the history as it was.
    const later = doMove(state, fixtureGames().find((g) => g.people.includes(false))!.moves[60]!.move).after;
    expect(viewOf(back, later, seat, 'run', marks)).toBeNull();
    const swapped: GameState = { ...state, players: state.players.map((p, i) => (i === seat ? { ...p, hand: state.drawPile.slice(0, p.hand.length) } : p)) };
    expect(viewOf(back, swapped, seat, 'run', marks)).toBeNull();
    for (const bad of [undefined, null, 7, {}, { ...log, rows: [] }, { ...log, rows: [['x']] }, { ...log, rows: 'all' }] as (TableLog | unknown)[]) expect(readLog(bad, state, 'run')).toBeNull();
    expect(readLog(log, state, 'another run')).toBeNull();
    expect(readLog(log, later, 'run')).toBeNull();
    expect(readLog(log, swapped, 'run')).toBeNull();
  });

  it('is refused when only the cards of the turn differ: every count and every pile top agrees', () => {
    const { state, log } = play(fixtureGames().find((g) => g.people.includes(false))!.moves.findIndex((m, i, all) => i > 1 && m.move !== 'E' && all[i - 1]!.move !== 'E') + 1);
    expect(state.cardsPlayedThisTurn).toBeGreaterThan(1);
    expect(readLog(log, state, 'run')).not.toBeNull();
    const first = { ...state.turnPlays![0]!, value: state.drawPile[0]!.value };
    expect(readLog(log, { ...state, turnPlays: [first, ...state.turnPlays!.slice(1)] }, 'run')).toBeNull();
  });

  it('gives up its history rather than guess when it was not told of something', () => {
    const { state, log, marks } = play(20);
    const { deed, after } = doMove(state, fixtureGames().find((g) => g.people.includes(false))!.moves[20]!.move);
    expect(addDeed(log, { ...state, cardsPlayedThisTurn: state.cardsPlayedThisTurn + 1 }, deed, after, marks)).toBe(false);
  });
});
