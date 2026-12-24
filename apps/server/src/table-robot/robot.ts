// The two-player robot (tools/tables/value/brain/src/play.rs): the network judges the position after each action, and its best few are then tried in the
// same possible tables, dealt from the seat's own view. It is given a View and nothing else.
import { Ears, SILENT, WILD_SLOT, type Heard } from './chance.js';
import { CUTS, D, GONE, HEADS, IN_PILE, MINE, Net, PLAIN, grade, markRow, seenTop, wildRow } from './net.js';
import { Random, type Seed } from './random.js';
import { Game, WILD, allows, canEnd, canSkip, canTrade, cardsLeft, landed, legal, now, required, skipLoses, tradesThisTurn, wildsLeft, type Action, type Marker, type View } from './table.js';
const f = Math.fround;

export const LOOK = { worlds: 16, keep: 4, gap: f(0.2), sure: 2.5, toEnd: 12, trust: 16 };
const ALPHA = f(0.1);
export const worth = (p: ArrayLike<number>): number => { let s = 0; for (let k = 1; k < HEADS; k += 1) s = f(s + p[k]!); return f(p[0]! + f(f(ALPHA * s) / 7)); };
export const ended = (left: number): Float32Array => Float32Array.from(CUTS, (c) => (left <= c ? 1 : 0));
export interface Choice { action: Action; worth: number; over: boolean }

/** The position after an action. `left` counts every card not yet played, `fits` my legal plays. */
interface After { mine: number; left: number; played: number; fits: number; done?: boolean; skipped?: boolean; coming?: boolean; /** Wild cards in my hand after it, and whether it put one down. */ wilds: number; wildDown?: boolean }

// Room to work in. Judging never calls itself, so one set will do.
const four = (): Float32Array[] => [0, 1, 2, 3].map(() => new Float32Array(D));
const base = four(), less = four(), moved = four(), fresh = new Float32Array(D), views = [new Uint8Array(112), new Uint8Array(112)], nears = [new Uint8Array(112), new Uint8Array(112)], without = [new Uint8Array(112), new Uint8Array(112)], plain = new Float32Array(PLAIN);

/** Every action worth a thought with the network's opinion of what follows. Left out is the skip that loses at once. */
export function choices(net: Net, ears: Ears, v: View): { choices: Choice[]; heard: Heard } {
  const g = v.public, m = now(g), set = g.settings, me = v.me, other = 1 - me, person = g.people[other]!, heard = ears.hear(v), { hand } = v, theirs = m.sizes[other]!, tops = m.tops;
  const need = required(set, m.drawLeft), left = cardsLeft(g), draw = m.drawLeft, traded = set.trade !== 'off' && tradesThisTurn(g) > 0, myWilds = hand.filter((c) => c === WILD).length, wildsOut = wildsLeft(g) - myWilds, wildNow = set.wilds > 0 ? wildRow(myWilds, wildsOut) : -1, skips = set.skip !== 'off', swaps = set.trade !== 'off';
  for (const x of [...views, ...nears]) x.fill(0);
  const put = (to: Uint8Array[], c: number, w: number): void => { to[0]![c] = w; to[1]![101 - c] = w; };
  // Everything not played and not mine is unseen. `odds` is 0 for played cards, so ask the view.
  const seen = new Uint8Array(128); for (const x of g.past) if (x.deed === 'play') seen[x.card] = 1; for (const c of hand) if (c !== WILD) { seen[c] = 1; put(views, c, MINE); }
  for (let c = set.lo; c <= set.hi; c += 1) if (!seen[c]) put(views, c, grade(heard.odds[c]!)); const nearby = heard.inPile.filter((c) => c < WILD_SLOT); for (const c of nearby) put(nears, c, IN_PILE);
  const near = (k: number): Uint8Array | null => (nearby.length ? nears[k >> 1]! : null);
  const describe = (a: After): void => {
    const x = plain, done = !!a.done || !!a.skipped; x.fill(0);
    x[0] = a.mine / 7; x[1] = theirs / 7; x[2] = draw / 84; x[3] = draw === 0 ? 1 : 0; x[4] = Math.min(draw, 20) / 20; x[5] = done ? 1 : 0; x[6] = done ? 0 : Math.max(0, need - a.played) / 2; x[7] = done ? 0 : Math.min(a.played, 8) / 4;
    x[8] = theirs === 0 ? 1 : 0; x[9] = a.mine === 0 ? 1 : 0; x[10] = person ? 1 : 0; x[11] = a.left / 98; x[12] = Math.min(a.left, 20) / 20; x[13] = need / 2; x[14] = heard.ways[SILENT]!; x[15] = Math.min(a.fits, 12) / 8;
    x[21] = theirs === 0 ? 0.25 : 0; x[22] = (set.hand - 7) / 4; x[23] = set.minCards - 2; x[24] = set.refill ? 1 : 0; x[25] = f((set.hi - set.lo + 1) / 98) - 1;
    if (skips) {
      const row = a.skipped ? g.skipsInARow + 1 : a.played > m.played ? 0 : g.skipsInARow, toLoss = 2 - row;
      x[28] = set.skip === 'once' ? 1 : 0; x[29] = set.skip === 'unlimited' ? 1 : 0; x[30] = a.skipped && set.skip === 'once' ? 0 : allows(set.skip, g.skips[me]!) ? 1 : 0; x[31] = allows(set.skip, g.skips[other]!) ? 1 : 0; x[33] = row / 6; x[34] = toLoss === 1 ? 1 : 0; x[35] = toLoss === 2 ? 1 : 0; x[36] = a.skipped ? 1 : 0;
    }
    if (swaps) {
      const coming = a.coming ? 1 : 0; x[37] = set.trade === 'once' ? 1 : 0; x[38] = set.trade === 'unlimited' ? 1 : 0; x[39] = coming && set.trade === 'once' ? 0 : allows(set.trade, g.trades[me]!) ? 1 : 0; x[40] = allows(set.trade, g.trades[other]!) ? 1 : 0;
      x[42] = !done && (traded || coming) ? 1 : 0; x[43] = coming; x[44] = Math.min(heard.inPile.length + coming, 14) / 7;
    }
    if (set.wilds > 0) {
      const mine = a.wilds, out = wildsOut + myWilds - mine - (a.wildDown ? 1 : 0); let theirs = 0; for (let i = 0; i < 4; i += 1) theirs = f(theirs + heard.odds[WILD_SLOT + i]!);
      x[45] = set.wilds / 4; x[46] = mine / 4; x[47] = out / 4; x[48] = mine >= 1 ? 1 : 0; x[49] = mine >= 2 ? 1 : 0; x[50] = out >= 1 ? 1 : 0; x[51] = theirs; x[52] = Math.max(0, f(out - theirs)); x[53] = mine + out === 0 ? 1 : 0;
    }
  };
  const marks = [0, 1, 2, 3].map((p) => markRow(m.marks[other]![p]!, person, false)); const top = tops.map(seenTop); for (let k = 0; k < 4; k += 1) net.full(base[k]!, views[k >> 1]!, near(k), top[k]!);
  const fitsWithout = (c: number | null, t: readonly number[]): number => { let n = 0; const skip = c === null ? -1 : hand.indexOf(c); for (let i = 0; i < hand.length; i += 1) if (i !== skip) for (let k = 0; k < 4; k += 1) if (legal(hand[i]!, t[k]!, k)) n += 1; return n; };
  const out: Choice[] = [], swapped: Choice[] = [], trading = canTrade(g);
  const judge = (sums: Float32Array[], action: Action, t: readonly number[], r: readonly number[], to: Choice[], wild = wildNow): void => { to.push({ action, worth: worth(net.heads(sums, { tops: t, marks: r, wild, plain })), over: false }); };
  for (const c of new Set(hand)) {
    const isWild = c === WILD, wilds = myWilds - (isWild ? 1 : 0);
    const piles = [0, 1, 2, 3].filter((p) => legal(c, tops[p]!, p)); if (piles.length === 0 && !trading) continue;
    for (let k = 0; k < 4; k += 1) { less[k]!.set(base[k]!); if (!isWild) net.without(less[k]!, views[k >> 1]!, top[k]!, k < 2 ? c : 101 - c); } for (let d = 0; d < 2; d += 1) without[d]!.set(views[d]!); if (!isWild) put(without, c, GONE);
    for (const p of piles) {
      const t = tops.slice(); t[p] = landed(c, tops[p]!, p); const action: Action = { type: 'play', card: c, pile: p }, mine = hand.length - 1, played = m.played + 1, fits = fitsWithout(c, t);
      // Over: every card is down, or I have no card that fits and have not played enough.
      if (left === 1) { out.push({ action, worth: worth(ended(0)), over: true }); continue; } if (fits === 0 && played < need && !set.refill) { out.push({ action, worth: worth(ended(left - 1)), over: true }); continue; }
      describe({ mine, left: left - 1, played, fits, done: mine === 0 && !set.refill, wilds, wildDown: isWild }); net.full(fresh, without[p >> 1]!, near(p), seenTop(t[p]!, p)); const r = marks.slice(); r[p] = markRow(m.marks[other]![p]!, person, t[p] !== tops[p]); judge(less.map((a, k) => (k === p ? fresh : a)), action, t, r, out, isWild ? wildRow(wilds, wildsOut) : wildNow);
    }
    // A trade is judged before its new card is seen: the card is still to come.
    if (trading) { for (let k = 0; k < 4; k += 1) { moved[k]!.set(less[k]!); if (!isWild) net.intoPile(moved[k]!, views[k >> 1]!, top[k]!, k < 2 ? c : 101 - c); } describe({ mine: hand.length - 1, left, played: m.played, fits: fitsWithout(c, tops), coming: true, wilds }); judge(moved, { type: 'trade', card: c }, tops, marks, swapped, isWild ? wildRow(wilds, wildsOut + 1) : wildNow); }
  }
  if (canEnd(g)) { describe({ mine: hand.length, left, played: 0, fits: fitsWithout(null, tops), done: true, wilds: myWilds }); judge(base, { type: 'end' }, tops, marks, out); }
  if (canSkip(g) && !skipLoses(g)) { describe({ mine: hand.length, left, played: m.played, fits: fitsWithout(null, tops), skipped: true, wilds: myWilds }); judge(base, { type: 'skip' }, tops, marks, out); }
  out.push(...swapped); return { choices: out, heard };
}
/** The last of the best. */
export const best = (c: readonly Choice[]): number => { let b = 0; for (let i = 1; i < c.length; i += 1) if (c[i]!.worth >= c[b]!.worth) b = i; return b; };

interface Guess { game: Game; back: Seed }
/** A traded card goes back to any place in the pile with equal chance, as at the real table. */
const act = (game: Game, a: Action, back: Random): void => { game.act(a, a.type === 'trade' ? back.below(game.now.drawLeft) : 0); };
/** 0, 1/2, 1/4, 3/4, 1/8, ...: any number of these from the start on lie about evenly between 0 and 1. */
const inSteps = (i: number): number => { let r = 0; for (let b = 0.5, n = i; n; n >>= 1, b /= 2) if (n & 1) r += b; return r; };

function deal(ears: Ears, v: View, heard: Heard, count: number, rng: Random): Guess[] {
  const as: Marker[] = [{ kind: 'exact' }, { kind: 'some', ticked: 6 }, { kind: 'late', by: 1 }, { kind: 'late', by: 1 }, { kind: 'late', by: 3 }, { kind: 'late', by: 3 }, { kind: 'never' }]; const ways = Ears.ways(ears.aboutMe);
  const myWay = (): Marker => { if (!v.public.people[v.me]) return as[0]!; let r = rng.unit(); for (let k = 0; k < 7; k += 1) { r -= ways[k]!; if (r < 0) return as[k]!; } return as[SILENT]!; };
  const games = ears.worlds(v, heard.ways, count, rng).map(({ world, way }) => { const mine = myWay(); return Game.guess(v, world, v.me === 0 ? [mine, as[way]!] : [as[way]!, mine]); });
  if (v.public.settings.trade === 'off') return games.map((game) => ({ game, back: { hi: 0, lo: 0 } }));
  // The next card is taken in even steps through each table's own pile, lowest card to highest.
  const start = rng.unit(); return games.map((game, i) => { const u = (start + inSteps(i)) % 1, pile = game.pile.slice().sort((a, b) => a - b); if (pile.length) game.nextCard(pile[Math.min(Math.floor(u * pile.length), pile.length - 1)]!); return { game, back: rng.next() }; });
}
/** What `action` leads to in one possible table: I finish my turn, the partner takes theirs, each from their own view of that table, and I judge my next. */
function tryOut(net: Net, ears: Ears, guess: Guess, action: Action, me: number): number {
  const game = guess.game.copy(), back = new Random(guess.back), i = ears.copy(); let they: Ears | null = null, away = false; const toEnd = cardsLeft(game.public) <= LOOK.toEnd; act(game, action, back); away = game.now.turn !== me;
  while (game.now.phase === 'playing') {
    const turn = game.now.turn, view = game.view(turn); let e = i; if (turn === me) { if (away && !toEnd) { const c = choices(net, i, view).choices; return c[best(c)]!.worth; } } else { away = true; e = they ??= Ears.assumed(view, ears.aboutMe); }
    const c = choices(net, e, view).choices; act(game, c[best(c)]!.action, back);
  }
  return worth(ended(cardsLeft(game.public)));
}

export interface Decision { action: Action; worlds: number; cutShort: boolean; opinions: Choice[] }
export interface Options { worlds?: number; /** Milliseconds; when they are up it chooses from what it has seen so far. */ limitMs?: number; clock?: () => number }

/** One seat at one table. Hand it the seat's view at each of its decisions. The seed must not come from the deal. */
export class Robot {
  private ears = new Ears();
  private readonly net: Net;
  constructor(net: Net) { this.net = net; }
  choose(v: View, seed: Seed, options: Options = {}): Decision {
    const { choices: c, heard } = choices(this.net, this.ears, v), first = best(c), clock = options.clock ?? (() => performance.now()), stop = clock() + (options.limitMs ?? Infinity), count = options.worlds ?? LOOK.worlds; const own: Decision = { action: c[first]!.action, worlds: 0, cutShort: false, opinions: c };
    let order = c.map((_, i) => i).sort((a, b) => c[b]!.worth - c[a]!.worth); const top = c[order[0]!]!.worth; order = order.filter((i) => c[i]!.worth >= f(top - LOOK.gap) && !c[i]!.over);
    // The best few, and the best skip and the best trade even if they are not among those.
    const extra = (['skip', 'trade'] as const).map((k) => order.findIndex((i) => c[i]!.action.type === k)).filter((k) => k >= LOOK.keep).map((k) => order[k]!); order = [...order.slice(0, LOOK.keep), ...extra]; if (count === 0 || order.length < 2) return own;
    const guesses = deal(this.ears, v, heard, count, new Random(seed)); let got = order.map((i) => ({ i, worth: [] as number[] })), seen = 0;
    for (let n = 0; n < guesses.length; n += 1) {
      const row: number[] = []; for (const x of got) { if (clock() > stop) return seen < 8 ? { ...own, worlds: seen, cutShort: true } : { ...own, action: c[this.pick(got, c, order[0]!)]!.action, worlds: seen, cutShort: true }; row.push(tryOut(this.net, this.ears, guesses[n]!, c[x.i]!.action, v.me)); }
      // A table counts only when every action was tried in it.
      got.forEach((x, k) => x.worth.push(row[k]!)); seen = n + 1;
      if (n >= 7 && n % 4 === 3) { const b = got[lead(got)]!.worth; got = got.filter((x) => { const [d, e] = ahead(b, x.worth); return d <= f(LOOK.sure * e) || d <= 0; }); if (got.length === 1) break; }
    }
    return { ...own, action: c[this.pick(got, c, order[0]!)]!.action, worlds: seen };
  }
  /** The leader, unless with the network's own opinion counted as `trust` tables its first choice still comes out better. */
  private pick(got: Tried[], c: readonly Choice[], own: number): number {
    const b = got[lead(got)]!, o = got.find((x) => x.i === own); if (!o || o === b) return b.i; const n = b.worth.length, [d] = ahead(b.worth, o.worth); return f(f(f(n * d) + f(LOOK.trust * f(c[b.i]!.worth - c[own]!.worth))) / (n + LOOK.trust)) < 0 ? own : b.i;
  }
}
interface Tried { i: number; worth: number[] }
const sum = (x: readonly number[]): number => { let s = 0; for (const y of x) s = f(s + y); return s; };
const lead = (got: readonly Tried[]): number => { let b = 0, top = sum(got[0]!.worth); for (let i = 1; i < got.length; i += 1) { const s = sum(got[i]!.worth); if (s >= top) { b = i; top = s; } } return b; };
/** How far a is ahead of b on the same tables, and the uncertainty of that. */
function ahead(a: readonly number[], b: readonly number[]): [number, number] {
  const n = a.length, d = a.map((x, i) => f(x - b[i]!)), mean = f(sum(d) / n), v = f(sum(d.map((x) => { const y = f(x - mean); return f(y * y); })) / Math.max(n - 1, 1)); return [mean, f(Math.sqrt(f(v / n)))];
}
