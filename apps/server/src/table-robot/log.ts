import { WILD_CARDS_MAX, type GameSettings, type GameState, type ReactionState, type ReactionType } from '@upndown/shared-types';
import { z } from 'zod';
import { WILD, landed, type Limit, type Mine, type Moment, type Settings, type View } from './table.js';

// What the table robot remembers of a game: every move and the marks since the deal, as anyone at the table saw them, and for each robot seat the cards
// that seat itself drew. HARD RULE: a robot may know only what a person in its seat could know. So this file never reads the draw pile's cards or a
// hand that is not a robot's own; of those it takes the counts alone. table-robot-log.test.ts runs it on states whose hidden cards cannot be read.

const DEEDS = ['deal', 'play', 'end', 'skip', 'trade'] as const;
// A wild card is WILD here, as in the robot: all wild cards look alike, so none is ever told from another.
export type Deed = { type: 'play'; card: number; pile: number } | { type: 'end' } | { type: 'skip' } | { type: 'trade' };
const MARK: Record<ReactionType, number> = { like: 1, love: 2, really_love: 3 };

// One deed and the table just after it, as numbers, because up to 500 games are kept in memory and saved every few seconds:
// deed, seat, card, pile, whose turn, cards played this turn, cards in the draw pile, then each seat's hand size, then each seat's marks.
type Row = number[];
const FIXED = 7;
// Longest history kept. A game has some 200 deeds, more with unlimited skips and trades; past this the older robot takes over.
const MOST_ROWS = 400;

export interface TableLog {
  // The run it belongs to, so a history can never be used for another game under the same code.
  run: string;
  rows: Row[];
  // Per robot seat: at which row, the card given away in a trade (0 for none, WILD_GIVEN for a wild card), then the cards drawn.
  drew: Record<string, Row[]>;
}

const WILD_GIVEN = 1000;
const count = z.number().int().min(0).max(1000);
const logSchema = z.object({ run: z.string().max(100), rows: z.array(z.array(count).max(FIXED + 12)).min(1).max(MOST_ROWS), drew: z.record(z.string(), z.array(z.array(count).max(20)).max(MOST_ROWS)) });

const limitOf = (s: GameSettings, k: 'skip' | 'trade'): Limit => s.cheatLimits?.[k] ?? 'off';
const settingsOf = (s: GameSettings): Settings => ({ lo: s.minCardValue, hi: s.maxCardValue, hand: s.handSize, minCards: s.minCardsPerTurn, refill: s.autoRefillHand, skip: limitOf(s, 'skip'), trade: limitOf(s, 'trade'), silent: s.silentTable ?? false, wilds: s.wildCards ?? 0 });

// The tables where the stronger robots play. Everywhere else the older robot does.
// For two: the rules the network was trained for. For three to six the network learned from tables of robots alone, and beside people it is better than the
// older robot only with wild cards or at Hard, and only while most of the table is robots (measured on 24 December 2026).
export function tableRobotFits(state: GameState): boolean {
  const s = settingsOf(state.settings);
  if (state.isSolitaire || s.lo !== 2 || s.hi !== 99 || s.refill || s.silent || s.wilds > WILD_CARDS_MAX) return false;
  const normal = s.hand === 7 && s.minCards === 2;
  const seats = state.players.length;
  if (seats === 2) return normal;
  const robots = state.players.filter((p) => p.robot).length;
  const hard = s.hand === 6 && s.minCards === 3;
  return seats >= 3 && seats <= 6 && robots >= 2 && seats - robots <= 2 && (hard || (normal && s.wilds > 0));
}

// `cards` without `gone`, each taken out once: a hand can hold several wild cards.
const without = (cards: readonly number[], gone: readonly number[]): number[] => {
  const rest = cards.slice();
  for (const c of gone) { const i = rest.indexOf(c); if (i >= 0) rest.splice(i, 1); }
  return rest;
};

const packMarks = (state: GameState, marks: ReactionState): number[] => state.players.map((p) => {
  const mine = marks[p.id];
  return [0, 1, 2, 3].reduce((sum, pile) => { const m = mine?.[pile]; return sum + (m ? MARK[m] : 0) * 4 ** pile; }, 0);
});
const unpackMarks = (packed: number): number[] => [0, 1, 2, 3].map((pile) => Math.floor(packed / 4 ** pile) % 4);

const publicPart = (state: GameState): number[] => [state.currentPlayerIndex, state.cardsPlayedThisTurn, state.drawPile.length, ...state.players.map((p) => p.hand.length)];
const rowOf = (state: GameState, seat: number, deed: Deed | { type: 'deal' }, marks: ReactionState): Row => {
  const play = deed.type === 'play' ? deed : { card: 0, pile: 0 };
  return [DEEDS.indexOf(deed.type), seat, play.card, play.pile, ...publicPart(state), ...packMarks(state, marks)];
};
const sameTable = (row: Row, state: GameState): boolean => {
  const now = publicPart(state);
  return row.length === FIXED + 2 * state.players.length && now.every((n, i) => row[4 + i] === n);
};
const givenCard = (gave: number): number => (gave === WILD_GIVEN ? WILD : gave);
const ownHand = (state: GameState, seat: number): number[] => state.players[seat]!.hand.map((c) => c.value);

// The start of a history, from the state just after the deal.
export function startLog(state: GameState, run: string, marks: ReactionState): TableLog {
  const drew: TableLog['drew'] = {};
  state.players.forEach((p, seat) => { if (p.robot) drew[seat] = [[0, 0, ...ownHand(state, seat)]]; });
  return { run, rows: [rowOf(state, 0, { type: 'deal' }, marks)], drew };
}

// Adds what the player on turn did. `marksBefore` is what the board showed when they did it: marks may be set between two deeds, so the last row's
// marks are settled only now. When playing the last card also ended the turn, tell of the play alone, with the state after both.
// False when the history no longer fits the game (something happened that it was not told of); the caller then lets it go.
export function addDeed(log: TableLog, before: GameState, deed: Deed, after: GameState, marksBefore: ReactionState): boolean {
  const last = log.rows[log.rows.length - 1]!;
  if (log.rows.length >= MOST_ROWS || !sameTable(last, before) || before.players.length !== after.players.length) return false;
  last.splice(FIXED + before.players.length, before.players.length, ...packMarks(before, marksBefore));
  const seat = before.currentPlayerIndex;
  const own = log.drew[seat];
  if (own) {
    const held = without(ownHand(before, seat), deed.type === 'play' ? [deed.card] : []);
    const now = ownHand(after, seat);
    let drew = without(now, held);
    let gave = 0;
    if (deed.type === 'trade') {
      // A hand that looks the same after a trade gave a wild card and drew one.
      const given = without(held, now)[0] ?? WILD;
      if (drew.length === 0) drew = [WILD];
      gave = given === WILD ? WILD_GIVEN : given;
    }
    if (drew.length > 0) own.push([log.rows.length, gave, ...drew]);
  }
  log.rows.push(rowOf(after, seat, deed, {}));
  return true;
}

// Takes back the last play. Only people undo, and only plays, so no robot's own cards change. What the undone card was is forgotten.
export function undoDeed(log: TableLog, restored: GameState): boolean {
  if (DEEDS[log.rows[log.rows.length - 1]![0]!] !== 'play' || log.rows.length < 2) return false;
  log.rows.pop();
  return sameTable(log.rows[log.rows.length - 1]!, restored);
}

// What the robot in `seat` knows, for the thinking part. Null when the history does not tell this very game: then the older robot plays.
export function viewOf(log: TableLog, state: GameState, seat: number, run: string | null, marks: ReactionState): View | null {
  const own = log.drew[seat];
  if (!own || log.run !== run || !sameTable(log.rows[log.rows.length - 1]!, state)) return null;
  const n = state.players.length;
  const settings = settingsOf(state.settings);
  const skips = state.players.map(() => 0);
  const trades = state.players.map(() => 0);
  let skipsInARow = 0;
  let tops = [settings.lo - 1, settings.lo - 1, settings.hi + 1, settings.hi + 1];
  const past: Moment[] = [];
  let hand: number[] = [];
  let next = 0;
  for (const [t, row] of log.rows.entries()) {
    const [d, who, card, pile, turn, played, drawLeft] = row as [number, number, number, number, number, number, number];
    const deed = DEEDS[d];
    if (!deed || who >= n || pile > 3 || row.length !== FIXED + 2 * n) return null;
    if (deed === 'play') { tops = tops.slice(); tops[pile] = landed(card, tops[pile]!, pile); skipsInARow = 0; if (who === seat) hand = without(hand, [card]); }
    if (deed === 'skip') { skips[who]! += 1; skipsInARow += 1; }
    if (deed === 'trade') trades[who]! += 1;
    for (; own[next]?.[0] === t; next += 1) { const [, gave, ...drew] = own[next]!; hand = [...without(hand, gave ? [givenCard(gave)] : []), ...drew]; }
    past.push({ seat: who, deed, card, pile, tops, turn, played, drawLeft, sizes: row.slice(FIXED, FIXED + n), marks: row.slice(FIXED + n).map(unpackMarks), phase: 'playing' });
  }
  past[past.length - 1]!.marks = packMarks(state, marks).map(unpackMarks);
  hand.sort((a, b) => a - b);
  const held = ownHand(state, seat).sort((a, b) => a - b);
  // A saved history could be older than the saved game (written by an older version of the server): the piles and the robot's own cards must agree.
  if (hand.join() !== held.join() || state.foundationPiles.some((p) => tops[p.id] !== p.topCard.value)) return null;
  const mine: Mine[] = own.map(([at, gave, ...drew]) => ({ at: at!, drew, gave: gave ? givenCard(gave) : null }));
  return { me: seat, hand, mine, public: { settings, people: state.players.map((p) => !p.robot), past, skips, trades, skipsInARow } };
}

// A history read back from the database, or null when it is missing, damaged or does not tell this very game. An older version of the server saves the
// game but leaves the history as it was, so after a rollback and a new deploy it can be false though every count agrees: a card was taken back and
// another played. That can only happen within one turn, so the pile tops, the robots' own cards and the cards of this turn are compared as well.
export function readLog(saved: unknown, state: GameState, run: string | null): TableLog | null {
  const parsed = logSchema.safeParse(saved);
  if (!parsed.success) return null;
  const log = parsed.data;
  if (state.players.some((p, seat) => p.robot && !viewOf(log, state, seat, run, {}))) return null;
  // A trade may come between two plays. The game keeps a wild card by the value it landed as, so its flag is compared instead.
  const plays = log.rows.filter((row) => DEEDS[row[0]!] === 'play');
  const thisTurn = plays.slice(Math.max(0, plays.length - state.cardsPlayedThisTurn)).map((row) => row[2]);
  return thisTurn.join() === (state.turnPlays ?? []).map((c) => (c.wild ? WILD : c.value)).join() ? log : null;
}
