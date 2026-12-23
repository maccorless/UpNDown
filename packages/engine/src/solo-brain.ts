import type { Card, FoundationPile, GameState } from '@upndown/shared-types';
import { change, Eval, GONE, HAND, Node, Pos, seenTop, UNSEEN, type Change, type SoloBrain } from './solo-net.js';

export { loadSoloBrain, SOLO_BRAIN_MARK, type SoloBrain } from './solo-net.js';

// The solitaire robot: a value network (solo-net.ts) that judges a position just after a card is played and before the next one is drawn, and a search that
// averages over the cards that could be drawn, up to three draws ahead. It is given which cards are still unseen (what a player who remembers the
// cards played knows) and never the order of the draw pile. It plays cards 2 to 99 without wild cards, with a hand of 7 or 8:
// it was trained on hands of 7 and plays both.
// The Rust original is tools/solitaire/lab-search/src/search.rs.

// What the robot is told. `unseen` is a set: its order means nothing and is never read.
export interface SoloView { tops: readonly [number, number, number, number]; hand: readonly number[]; unseen: readonly number[] }
export interface SoloChoice { card: number; pile: number; value: number }
// With this many unseen cards or fewer, a play's worth is the exact chance of winning and not an estimate.
export const SOLO_EXACT_AT = 2;

// One more draw ahead. For the plays being chosen between: the best `plays` of them within `near` (a ratio) of the best so far, over up to `draws` of the unseen
// cards (the same ones for every play; a play is dropped as soon as it trails by `sure` standard errors). With fewer than two plays this level is used only
// inside a deeper one, where it goes over `inner` (else `draws`) of the unseen cards. For each card, the best of `replies` replies within `gap` (a ratio) of the
// best; from three draws ahead, only `further` of those, within `close` of the best at one draw, are looked at further.
export interface SoloLevel { plays: number; near: number; draws: number; replies: number; gap: number; sure: number; further?: number; close?: number; inner?: number }
export interface SoloSearchOptions {
  // Plays looked at one draw ahead: at most `width` (none: the network's opinion alone), each within `near` of the best by the network alone.
  width?: number; near?: number;
  // Replies from the hand tried for each drawn card: at most `keep`, each within `gap` of the best before the draw.
  keep?: number; gap?: number;
  // The drawn card is not tried as a forward step longer than this, unless nothing else can be played.
  step?: number;
  // Two draws ahead, three draws ahead, and so on. An empty list looks one draw ahead only.
  levels?: readonly SoloLevel[];
  // In those further looks, the last draw is averaged over about `leaf` of the unseen cards, evenly spread, and the draws on the way there (which choose the
  // replies worth looking at further) over about `mid`.
  leaf?: number; mid?: number;
  exactAt?: number; alpha?: number;
  // Read every position in the mirror as well and take the average.
  both?: boolean;
  // Stop looking further after this long and answer with the best so far. The look one draw ahead is always finished.
  limitMs?: number;
}
// Three draws ahead, the setting used when none is given.
export const SOLO_THREE_AHEAD = {
  levels: [{ plays: 3, near: 0.5, draws: 99, replies: 3, gap: 0.5, sure: 2, inner: 2 }, { plays: 3, near: 0.6, draws: 99, replies: 3, gap: 0.5, sure: 2, further: 2, close: 0.7 }],
  leaf: 8, mid: 12
} satisfies SoloSearchOptions;

// Fewer draws than this say too little about a play to count.
const FEWEST = 6;
// With `keep` above this, no reply is left out.
const ALL = 24;

interface Reply { card: number; pile: number; hand: number; value: number }
// The value one draw ahead, on average and by the card drawn (not a number for a card left out).
interface OneAhead { value: number; byDraw: Float64Array }

const farther = (p: Pos, c: number, k: number): boolean => { const a = p.top[k]!, b = p.top[k ^ 1]!; return k < 2 ? c > b && b > a : c < b && b < a; };
const jump = (p: Pos, c: number, k: number): number => (k < 2 ? c - p.top[k]! : p.top[k]! - c);

// A number from 0 to 1 that depends only on which cards are listed (and `salt`): 64-bit mixing, in four parts of 16 bits, by a 128-bit multiplier.
const MIX = [0xc835, 0x5ced, 0xc060, 0xf39c, 0x7c15, 0x7f4a, 0x79b9, 0x9e37] as const;
export function startOf(cards: readonly number[], salt: number): number {
  let a = salt, b = 0, c = 0, d = 0;
  const y = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const card of cards) {
    // Turned left by 29 places (16 and 13), then mixed with the card.
    const x0 = (((d << 13) | (c >> 3)) & 0xffff) ^ card, x1 = ((a << 13) | (d >> 3)) & 0xffff, x2 = ((b << 13) | (a >> 3)) & 0xffff, x3 = ((c << 13) | (b >> 3)) & 0xffff;
    let carry = 0;
    for (let i = 0; i < 8; i += 1) {
      carry += x0 * MIX[i]! + (i > 0 ? x1 * MIX[i - 1]! : 0) + (i > 1 ? x2 * MIX[i - 2]! : 0) + (i > 2 ? x3 * MIX[i - 3]! : 0);
      y[i] = carry % 65536; carry = Math.floor(carry / 65536);
    }
    a = y[0]! ^ y[4]!; b = y[1]! ^ y[5]!; c = y[2]! ^ y[6]!; d = y[3]! ^ y[7]!;
  }
  return (d * 256 + (c >> 8)) / 16777216;
}
// The first n of the unseen cards that `byDraw` has a value for, in an order whose every beginning is spread evenly over the range. Where it starts depends only
// on which cards are unseen, so plays being compared meet the same draws. This order is the search's own: it has nothing to do with the draw pile's.
function spread(p: Pos, n: number, salt: number, byDraw: Float64Array): number[] {
  const cards: number[] = []; for (let c = 2; c < 100; c += 1) if (p.up[c] === UNSEEN && !Number.isNaN(byDraw[c]!)) cards.push(c);
  const size = cards.length, used = new Uint8Array(size), out: number[] = [];
  // Even steps of the golden ratio round the range (in 32-bit arithmetic, as the original).
  let x = startOf(cards, salt);
  while (out.length < Math.min(n, size)) {
    let i = Math.floor(Math.fround(x * size)) % size; while (used[i]) i = (i + 1) % size;
    used[i] = 1; out.push(cards[i]!);
    x = Math.fround(x + GOLDEN); x = Math.fround(x - Math.floor(x));
  }
  return out;
}
const GOLDEN = Math.fround(0.618034);

class Searcher {
  private readonly e: Eval;
  private readonly memo = new Map<string, number>(); private readonly deep = new Map<string, number>();
  private readonly spare: Int32Array[] = [];
  // Room for the sums used while looking one draw ahead: for each card held, of the four piles without it and of the two kinds of pile with it on top.
  private readonly less: Int32Array; private readonly fresh: Int32Array; private readonly own: Int32Array;
  private readonly dPile: Int32Array; private readonly dFresh: Int32Array; private readonly nothing: Int32Array;
  private readonly o: Required<Omit<SoloSearchOptions, 'limitMs'>>;
  private readonly until: number;
  private late = false;
  private turn = 0; // the card last drawn, which shifts the cards an uneven look goes over

  constructor(net: SoloBrain, options: SoloSearchOptions) {
    this.o = { width: 6, near: 0, keep: 3, gap: 0.3, step: 20, ...SOLO_THREE_AHEAD, exactAt: SOLO_EXACT_AT, alpha: 0.01, both: false, ...options };
    this.until = options.limitMs === undefined ? Infinity : performance.now() + options.limitMs;
    this.e = new Eval(net, this.o.both);
    const { d } = net;
    this.less = new Int32Array(8 * 4 * d); this.fresh = new Int32Array(8 * 2 * d); this.own = new Int32Array(6 * d);
    this.dPile = new Int32Array(4 * d); this.dFresh = new Int32Array(8 * 2 * d); this.nothing = new Int32Array(d);
  }

  // Out of time: whatever is being worked out is then thrown away, never kept.
  private stop(): boolean { return this.late || (this.until !== Infinity && (this.late = performance.now() >= this.until)); }

  // The sums after card c is played: of the four piles without it (to `less` at l), and of it as a top on the kinds asked for (to `fresh` at f).
  private without(n: Node, c: number, less: Int32Array, l: number, fresh: Int32Array, f: number, up: boolean, down: boolean): void {
    const { e } = this, { d } = e.net, { p } = n;
    const a = change(p.up, c, GONE), b = change(p.down, 101 - c, GONE);
    for (let k = 0; k < 4; k += 1) e.apply(n.pile, k * d, less, l + k * d, seenTop(p.top[k]!, k), k < 2 ? a : b);
    if (up) { n.sum(e, 0, c, fresh, f); e.apply(fresh, f, fresh, f, c, a); }
    if (down) { n.sum(e, 1, 101 - c, fresh, f + d); e.apply(fresh, f + d, fresh, f + d, 101 - c, b); }
  }
  // The worth of a play from sums made by `without`.
  private judge(p: Pos, c: number, k: number, less: Int32Array, l: number, fresh: Int32Array, f: number, alpha = this.o.alpha): number {
    const { e } = this, { d } = e.net;
    for (let j = 0; j < 4; j += 1) { e.from[j] = less; e.at[j] = l + j * d; e.plus[j] = this.nothing; e.plusAt[j] = 0; }
    e.from[k] = fresh; e.at[k] = f + (k >> 1) * d;
    return e.worth(p.top, k, c, alpha);
  }
  // The network's opinion of each play in the hand, best first. Leaves each card's sums in `less` and `fresh`, by its place in the hand.
  private replies(n: Node, alpha = this.o.alpha): Reply[] {
    const { d } = this.e.net, { p } = n; const out: Reply[] = [];
    p.hand.forEach((c, i) => {
      const can = [0, 1, 2, 3].map((k) => p.can(c, k)); const up = can[0]! || can[1]!, down = can[2]! || can[3]!;
      if (!up && !down) return;
      this.without(n, c, this.less, i * 4 * d, this.fresh, i * 2 * d, up, down);
      for (let k = 0; k < 4; k += 1) if (can[k]) out.push({ card: c, pile: k, hand: i, value: this.judge(p, c, k, this.less, i * 4 * d, this.fresh, i * 2 * d, alpha) });
    });
    return out.sort((a, b) => b.value - a.value);
  }

  // The replies worth trying one draw ahead, best first: of two piles of a kind only the nearer, and only short steps, but never fewer than the three shortest.
  private shortReplies(n: Node): Reply[] {
    const { o, less, fresh } = this, { d } = this.e.net, { p } = n; const { hand } = p;
    if (o.keep > ALL) return this.replies(n);
    let tries: Array<[step: number, hand: number, pile: number]> = [];
    for (let i = 0; i < hand.length; i += 1) for (let k = 0; k < 4; k += 1) if (p.can(hand[i]!, k) && !farther(p, hand[i]!, k)) tries.push([jump(p, hand[i]!, k), i, k]);
    tries.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    tries = tries.filter((x, i) => i < 3 || x[0] <= o.step);
    let up = 0, down = 0; for (const [, i, k] of tries) if (k < 2) up |= 1 << i; else down |= 1 << i;
    for (let i = 0; i < hand.length; i += 1) if (((up | down) >> i) & 1) this.without(n, hand[i]!, less, i * 4 * d, fresh, i * 2 * d, ((up >> i) & 1) === 1, ((down >> i) & 1) === 1);
    return tries.map(([, i, k]) => ({ card: hand[i]!, pile: k, hand: i, value: this.judge(p, hand[i]!, k, less, i * 4 * d, fresh, i * 2 * d) })).sort((a, b) => b.value - a.value);
  }

  // The average, over the cards that could come next, of the best reply by the network: over all of them, or over about `most`, evenly spread.
  private oneAhead(n: Node, most = Infinity): OneAhead {
    const { e, o, less, fresh, own, dPile, dFresh } = this, { d } = e.net, { p } = n; const { alpha } = o;
    // Replies from the hand are ranked once, as they look before the draw.
    const rs = this.shortReplies(n);
    let main = 0; while (main < rs.length && main < o.keep && rs[main]!.value >= o.gap * rs[0]!.value) main += 1;
    const byDraw = new Float64Array(100).fill(NaN); const stuck = e.finished(p.left(), alpha); let sum = 0;
    const every = Math.max(1, Math.floor(p.unseen / most)); let seen = every > 1 ? (p.unseen % every) + this.turn : 0, tried = 0;
    for (let c = 2; c < 100; c += 1) {
      if (p.up[c] !== UNSEEN) continue;
      seen += 1; if (seen % every !== 0) continue;
      tried += 1;
      const cu = change(p.up, c, HAND), cd = change(p.down, 101 - c, HAND);
      let best = -1, piles = false, done = 0;
      for (let j = 0; j < rs.length; j += 1) {
        const r = rs[j]!, near = Math.abs(r.card - c) === 10; if (j >= main && !near) continue;
        const s = r.pile >> 1, t = s === 0 ? r.card : 101 - r.card; let v: number;
        if (near) v = this.nearReply(n, r, c, cu, cd);
        else {
          if (!piles) { piles = true; for (let k = 0; k < 4; k += 1) e.delta(dPile, k * d, seenTop(p.top[k]!, k), k < 2 ? cu : cd); }
          const f = (r.hand * 2 + s) * d, bit = 1 << (r.hand * 2 + s);
          if (!(done & bit)) { done |= bit; e.delta(dFresh, f, t, s === 0 ? cu : cd); }
          for (let k = 0; k < 4; k += 1) { e.from[k] = less; e.at[k] = (r.hand * 4 + k) * d; e.plus[k] = dPile; e.plusAt[k] = k * d; }
          e.from[r.pile] = fresh; e.at[r.pile] = f; e.plus[r.pile] = dFresh; e.plusAt[r.pile] = f;
          v = e.worth(p.top, r.pile, r.card, alpha);
        }
        if (v > best) best = v;
      }
      // The drawn card itself. On a nearer pile it is better than on a farther one of the same kind.
      const can = (k: number): boolean => p.can(c, k) && !(main < rs.length && farther(p, c, k)) && !(rs.length > 0 && jump(p, c, k) > o.step);
      const k0 = can(0), k1 = can(1), k2 = can(2), k3 = can(3);
      if (k0 || k1 || k2 || k3) {
        this.without(n, c, own, 0, own, 4 * d, k0 || k1, k2 || k3);
        for (let k = 0; k < 4; k += 1) if (k === 0 ? k0 : k === 1 ? k1 : k === 2 ? k2 : k3) { const v = this.judge(p, c, k, own, 0, own, 4 * d); if (v > best) best = v; }
      }
      if (best < 0) best = stuck; // the game ends here, with these cards left
      byDraw[c] = best; sum += best;
    }
    return { value: sum / tried, byDraw };
  }
  // A reply with a card exactly ten from the drawn one: the two touch each other's rows, so take the draw first and then the play.
  private nearReply(n: Node, r: Reply, c: number, cu: Change, cd: Change): number {
    const { e, own } = this, { d } = e.net, { p } = n; const was = p.up[c]!;
    p.set(c, HAND);
    const a = change(p.up, r.card, GONE), b = change(p.down, 101 - r.card, GONE);
    p.set(c, was);
    for (let k = 0; k < 4; k += 1) { const t = seenTop(p.top[k]!, k); e.apply(n.pile, k * d, own, k * d, t, k < 2 ? cu : cd); e.apply(own, k * d, own, k * d, t, k < 2 ? a : b); }
    const s = r.pile >> 1, t = s === 0 ? r.card : 101 - r.card, f = (4 + s) * d;
    n.sum(e, s, t, own, f); e.apply(own, f, own, f, t, s === 0 ? cu : cd); e.apply(own, f, own, f, t, s === 0 ? a : b);
    return this.judge(p, r.card, r.pile, own, 0, own, 4 * d);
  }

  // Near the end, the exact chance of winning: every order the last cards could come in, with best play and no peeking.
  private exactAfter(p: Pos): number {
    if (p.left() === 0) return 1;
    if (p.unseen === 0) return this.exactBefore(p);
    let sum = 0;
    for (let d = 2; d < 100; d += 1) if (p.up[d] === UNSEEN) { const q = p.copy(); q.draw(d); sum += this.exactBefore(q); }
    return sum / p.unseen;
  }
  private exactBefore(p: Pos): number {
    const key = p.key(0), seen = this.memo.get(key); if (seen !== undefined) return seen;
    let best = 0;
    // Backward tens and small steps first: a certain win ends the look at once.
    for (const [c, k] of p.moves().sort((a, b) => jump(p, ...a) - jump(p, ...b))) { const q = p.copy(); q.play(c, k); best = Math.max(best, this.exactAfter(q)); if (best >= 1) break; }
    this.memo.set(key, best); return best;
  }

  // What a position after a play is worth, looking `ahead` draws ahead. `base` is the look one draw ahead, if it was already taken.
  private after(n: Node, ahead: number, base?: OneAhead): number {
    if (n.p.unseen <= this.o.exactAt) return this.exactAfter(n.p);
    const key = n.p.key(ahead), seen = this.deep.get(key); if (seen !== undefined) return seen;
    let value: number;
    if (ahead === 1) value = this.oneAhead(n, this.o.leaf).value;
    else {
      const from = base ?? this.oneAhead(n, this.o.mid), level = this.o.levels[ahead - 2]!, order = spread(n.p, level.inner ?? level.draws, ahead, from.byDraw); let sum = 0;
      for (const d of order) { sum += this.drawn(n, d, ahead, level) - from.byDraw[d]!; if (this.late) return 0; }
      value = from.value + sum / order.length;
    }
    this.deep.set(key, value); return value;
  }
  // What a position after a play is worth once card d has been drawn: the best reply, each looked at one draw less far.
  private drawn(n: Node, d: number, ahead: number, level: SoloLevel): number {
    if (this.stop()) return 0;
    const { e, o } = this; const z = n.drawn(e, d, this.spare.pop()); this.turn = d;
    const v = this.replies(z); let best = 0;
    if (v.length === 0) best = e.finished(z.p.left(), o.alpha);
    else {
      const cut = v[0]!.value * level.gap, nearEnd = z.p.unseen <= o.exactAt; const further: Array<[Node, OneAhead]> = [];
      for (const r of v.slice(0, level.replies)) {
        if (r.value < cut || this.stop()) break;
        const y = z.played(e, r.card, r.pile);
        if (ahead === 2 || nearEnd) best = Math.max(best, this.after(y, ahead - 1)); else further.push([y, this.oneAhead(y, o.mid)]);
      }
      further.sort((a, b) => b[1].value - a[1].value);
      for (const [y, base] of further.slice(0, level.further ?? 2)) { if (base.value < further[0]![1].value * (level.close ?? 0.8)) break; best = Math.max(best, this.after(y, ahead - 1, base)); }
    }
    this.spare.push(z.table()); return best;
  }

  rank(p: Pos): SoloChoice[] {
    const { e, o } = this; const root = Node.of(e, p);
    const exact = p.unseen <= o.exactAt;
    // Where nothing can win (or everything does), the network's opinion still takes the game as far as it can go.
    let v = this.replies(root, exact ? 1 : o.alpha).map(({ card, pile, value }) => ({ card, pile, value }));
    if (exact) {
      for (const x of v) { const q = p.copy(); q.play(x.card, x.pile); x.value = this.exactAfter(q) + 1e-4 * x.value; }
      return v.sort((a, b) => b.value - a.value);
    }
    if (v.length < 2 || o.width === 0) return v;
    const cut = v[0]!.value * o.near;
    v = v.slice(0, o.width).filter((x) => x.value >= cut);
    let plays = v.map((choice) => { const node = root.played(e, choice.card, choice.pile), base = this.oneAhead(node); choice.value = base.value; return { choice, node, base }; });
    plays.sort((a, b) => b.choice.value - a.choice.value);
    if (p.unseen > o.exactAt + 1) for (const [j, level] of o.levels.entries()) {
      if (level.plays < 2) continue;
      const least = plays[0]!.choice.value * level.near;
      let on = plays.slice(0, level.plays).filter((x) => x.choice.value >= least).map((play) => ({ play, add: [] as number[], before: play.choice.value }));
      if (on.length < 2) break;
      const tried = on;
      // What looking further adds, card by card: far steadier from card to card than the values themselves.
      const order = spread(p, level.draws, j + 2, plays[0]!.base.byDraw);
      for (const [i, d] of order.entries()) {
        const found = on.map((x) => this.drawn(x.play.node, d, j + 2, level) - x.play.base.byDraw[d]!);
        if (this.late) break;
        const n = i + 1;
        on.forEach((x, a) => { x.add.push(found[a]!); x.play.choice.value = x.play.base.value + x.add.reduce((s, y) => s + y, 0) / n; });
        if (n < FEWEST || n === order.length) continue;
        const top = on.reduce((a, b) => (b.play.choice.value >= a.play.choice.value ? b : a));
        on = on.filter((x) => {
          if (x === top) return true;
          const by = x.add.map((y, a) => top.add[a]! - y), m = by.reduce((s, y) => s + y, 0) / n;
          const spreadOut = by.reduce((s, y) => s + (y - m) ** 2, 0) / (n - 1);
          return top.play.choice.value - x.play.choice.value <= level.sure * Math.sqrt(spreadOut * Math.max(0, 1 / n - 1 / p.unseen)) + 1e-7;
        });
        if (on.length === 1) break;
      }
      // Stopped too soon to say anything: back to what was known before.
      if (this.late && on[0]!.add.length < FEWEST) { for (const x of tried) x.play.choice.value = x.before; break; }
      // Those still in the running go first, whatever a dropped play's half-finished figure says.
      const still = new Set(on.map((x) => x.play));
      plays = plays.sort((a, b) => Number(still.has(b)) - Number(still.has(a)) || b.choice.value - a.choice.value);
      if (this.late) break;
    }
    return plays.map((x) => x.choice);
  }
}

// Every play worth considering, best first, with its worth (about the chance of winning).
export function soloBrainRank(net: SoloBrain, view: SoloView, options: SoloSearchOptions = {}): SoloChoice[] {
  const p = new Pos(); p.top = [...view.tops];
  // Read in card order, so not even the order the caller listed them in can matter.
  for (const c of [...view.unseen].sort((a, b) => a - b)) p.set(c, UNSEEN);
  p.unseen = view.unseen.length;
  for (const c of [...view.hand].sort((a, b) => a - b)) { p.set(c, HAND); p.hand.push(c); }
  // Plays were looked at different distances ahead, so a lower-placed one can have the higher figure; it is given as no better than the one before it.
  let least = 1;
  return new Searcher(net, options).rank(p).map((x) => ({ ...x, value: (least = Math.min(least, x.value)) }));
}

// The games this robot knows: Normal (a hand of 8) and Hard (7).
export function soloBrainFits(state: GameState): boolean {
  const s = state.settings;
  return state.isSolitaire && s.minCardValue === 2 && s.maxCardValue === 99 && (s.handSize === 7 || s.handSize === 8) && !s.wildCards;
}

// What the robot may know of a game: the pile tops, the hand, and which cards are in neither the hand nor the played cards.
export function soloViewOf(state: GameState): SoloView {
  const tops = ([0, 1, 2, 3] as const).map((id) => (state.foundationPiles.find((p: FoundationPile) => p.id === id) as FoundationPile).topCard.value) as unknown as SoloView['tops'];
  return { tops, hand: state.players[0]!.hand.map((c: Card) => c.value), unseen: state.drawPile.map((c: Card) => c.value).sort((a, b) => a - b) };
}
