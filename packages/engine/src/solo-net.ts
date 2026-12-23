// The solitaire robot's value network, and the sums it is worked out from. For each pile there is a sum of learned rows, one row for every card still in the
// game, chosen by the pile's top, the card, where the card is and where the card ten above it is. The four sums go through three small layers to the chances of
// ending the game with few cards left. Rows are whole numbers, so a sum carried along from play to play is exactly the sum worked out afresh.
// The Rust original is tools/solitaire/lab-search/src/quick.rs.

export const GONE = 0, HAND = 1, UNSEEN = 2;
const PER_TOP = 98 * 6 + 1;
const STRIDE = PER_TOP + 1; // one more row for each top, all zero: "no row"
const ZERO = PER_TOP;
const TOPS = 101;
// Head k is the chance of ending with at most this many cards left. The first is a win.
const CUTS = [0, 1, 3, 6, 12, 20, 35, 55];

export interface SoloBrain {
  d: number; h1: number; h2: number; heads: number;
  rows: Int16Array; // STRIDE rows of d numbers for each top
  // The small layers turned on their side (all the weights of one input together), so an input of zero costs nothing.
  w1: Float32Array; b1: Float32Array; w2: Float32Array; b2: Float32Array; w3: Float32Array; b3: Float32Array;
}

// The file: five u32 (a mark, then the four sizes), d row scales (f32), the small layers (f32), then the rows as signed
// whole numbers of one or two bytes (told apart by the file's length).
export const SOLO_BRAIN_MARK = 0x31425355;
export function loadSoloBrain(file: ArrayBuffer): SoloBrain {
  const head = new Uint32Array(file, 0, 5);
  if (head[0] !== SOLO_BRAIN_MARK) throw new Error('Not a solitaire robot file');
  const [, d, h1, h2, heads] = head as unknown as [number, number, number, number, number];
  let at = 20;
  const take = (n: number): Float32Array => { const out = new Float32Array(file.slice(at, at + n * 4)); at += n * 4; return out; };
  const turned = (w: Float32Array, inputs: number, outputs: number): Float32Array => {
    const out = new Float32Array(w.length);
    for (let o = 0; o < outputs; o += 1) for (let i = 0; i < inputs; i += 1) out[i * outputs + o] = w[o * inputs + i]!;
    return out;
  };
  const scale = take(d);
  const w1 = turned(take(4 * d * h1), 4 * d, h1), b1 = take(h1), w2 = turned(take(h1 * h2), h1, h2), b2 = take(h2), w3 = turned(take(h2 * heads), h2, heads), b3 = take(heads);
  // The sums stay whole numbers; their scale goes into the first layer instead.
  for (let i = 0; i < 4 * d; i += 1) for (let o = 0; o < h1; o += 1) w1[i * h1 + o]! *= scale[i % d]!;
  const count = TOPS * PER_TOP * d, bytes = file.byteLength - at;
  if (bytes !== count && bytes !== count * 2) throw new Error('The solitaire robot file is the wrong length');
  const small = bytes === count ? new Int8Array(file, at) : new Int16Array(file, at);
  const rows = new Int16Array(TOPS * STRIDE * d);
  for (let t = 0; t < TOPS; t += 1) rows.set(small.subarray(t * PER_TOP * d, (t + 1) * PER_TOP * d), t * STRIDE * d);
  return { d, h1, h2, heads, rows, w1, b1, w2, b2, w3, b3 };
}

export const legal = (c: number, t: number, pile: number): boolean => (pile < 2 ? c > t || c + 10 === t : c < t || c === t + 10);
// A pile's top as the network sees it: down piles are mirrored, so every pile climbs.
export const seenTop = (t: number, pile: number): number => (pile < 2 ? t : 101 - t);

export type Play = [card: number, pile: number];

// What the player knows. `up[c]` says where card c is; `down` is the same in a mirror (card c at 101 - c).
export class Pos {
  top = [1, 1, 100, 100]; up = new Uint8Array(112); down = new Uint8Array(112); hand: number[] = []; unseen = 0;
  copy(): Pos { const p = new Pos(); p.top = this.top.slice(); p.up.set(this.up); p.down.set(this.down); p.hand = this.hand.slice(); p.unseen = this.unseen; return p; }
  set(c: number, s: number): void { this.up[c] = s; this.down[101 - c] = s; }
  draw(c: number): void { this.set(c, HAND); this.hand.push(c); this.unseen -= 1; }
  play(c: number, pile: number): void { const last = this.hand.pop()!; if (last !== c) this.hand[this.hand.indexOf(c)] = last; this.set(c, GONE); this.top[pile] = c; }
  // Two piles of a kind with the same top are the same play.
  can(c: number, k: number): boolean { return legal(c, this.top[k]!, k) && !((k === 1 && this.top[0] === this.top[1]) || (k === 3 && this.top[2] === this.top[3])); }
  moves(): Play[] { const out: Play[] = []; for (const c of this.hand) for (let k = 0; k < 4; k += 1) if (this.can(c, k)) out.push([c, k]); return out; }
  left(): number { return this.hand.length + this.unseen; }
  view(k: number): Uint8Array { return k < 2 ? this.up : this.down; }
  // Which cards are held, which are unseen, and the tops (the order within a kind does not matter), as a short text.
  key(extra: number): string {
    const [a, b, c, d] = this.top as [number, number, number, number]; const { up } = this;
    const codes = [extra, a < b ? a * 128 + b : b * 128 + a, c > d ? c * 128 + d : d * 128 + c];
    for (let i = 2; i < 100; i += 7) codes.push(up[i]! + 4 * (up[i + 1]! + 4 * (up[i + 2]! + 4 * (up[i + 3]! + 4 * (up[i + 4]! + 4 * (up[i + 5]! + 4 * up[i + 6]!))))));
    return String.fromCharCode(...codes);
  }
}

// A card changing place, as the rows to take out (at 0 and 2) and to put in (1 and 3): the same rows for every top.
export type Change = readonly [number, number, number, number];
export function change(v: Uint8Array, c: number, to: number): Change {
  const from = v[c]!, a = (c - 2) * 6 - 3, above = v[c + 10]!;
  const out = a + from * 3 + above, into = to === GONE ? ZERO : a + to * 3 + above;
  const below = c >= 12 ? v[c - 10]! : GONE;
  if (below === GONE) return [out, into, ZERO, ZERO];
  const b = (c - 12) * 6 - 3 + below * 3;
  return [out, into, b + from, b + to];
}

// Works on sums kept in larger arrays: a sum is named by its array and where it starts.
export class Eval {
  readonly logits: Float64Array;
  // Where the four sums, and what is to be added to each, are; set before `run`.
  readonly from: Int32Array[]; readonly at = [0, 0, 0, 0]; readonly plus: Int32Array[]; readonly plusAt = [0, 0, 0, 0];
  count = 0;
  private readonly h: Float32Array; private readonly g: Float32Array;
  private readonly col: Int32Array; private readonly x: Float64Array;
  private readonly none: Int32Array;
  private readonly order = [0, 0, 0, 0];

  constructor(readonly net: SoloBrain, private readonly both: boolean) {
    const { d, h1, h2, heads } = net;
    this.none = new Int32Array(d);
    this.from = [this.none, this.none, this.none, this.none]; this.plus = this.from.slice();
    this.logits = new Float64Array(heads); this.h = new Float32Array(h1); this.g = new Float32Array(h2);
    const most = Math.max(4 * d, h1, h2) + 4;
    this.col = new Int32Array(most); this.x = new Float64Array(most);
  }

  // to = from + change, for a pile with top t.
  apply(from: Int32Array, a: number, to: Int32Array, b: number, t: number, c: Change): void {
    const { d, rows } = this.net; const base = t * STRIDE;
    const r0 = (base + c[0]) * d, r1 = (base + c[1]) * d;
    if (c[2] === ZERO) { for (let i = 0; i < d; i += 1) to[b + i] = from[a + i]! - rows[r0 + i]! + rows[r1 + i]!; return; }
    const r2 = (base + c[2]) * d, r3 = (base + c[3]) * d;
    for (let i = 0; i < d; i += 1) to[b + i] = from[a + i]! - rows[r0 + i]! + rows[r1 + i]! - rows[r2 + i]! + rows[r3 + i]!;
  }
  // The change alone, to be added to several sums with the same top.
  delta(to: Int32Array, b: number, t: number, c: Change): void { this.apply(this.none, 0, to, b, t, c); }
  full(v: Uint8Array, t: number, to: Int32Array, b: number): void {
    const { d, rows } = this.net; const base = t * STRIDE;
    let r = (base + PER_TOP - 1) * d;
    for (let i = 0; i < d; i += 1) to[b + i] = rows[r + i]!;
    for (let c = 2; c < 100; c += 1) {
      const s = v[c]!; if (s === GONE) continue;
      r = (base + (c - 2) * 6 + (s - 1) * 3 + v[c + 10]!) * d;
      for (let i = 0; i < d; i += 1) to[b + i]! += rows[r + i]!;
    }
  }

  // What a position is judged by: the chance of winning, plus a little (alpha) for getting far. The piles are read in the order: of a kind, the one that has
  // moved less first. `top` is the piles' tops, with `pile` changed to `card`.
  worth(top: readonly number[], pile: number, card: number, alpha: number): number {
    this.count += 1;
    const t0 = pile === 0 ? card : top[0]!, t1 = pile === 1 ? card : top[1]!, t2 = pile === 2 ? card : top[2]!, t3 = pile === 3 ? card : top[3]!;
    const lo = t0 <= t1 ? 0 : 1, hi = t2 >= t3 ? 2 : 3;
    const { logits, order } = this; const { heads } = this.net;
    logits.fill(0);
    order[0] = lo; order[1] = 1 - lo; order[2] = hi; order[3] = 5 - hi; this.run();
    let share = 1;
    // The game's mirror image: the same sums, read with up and down piles changed over.
    if (this.both) { order[0] = hi; order[1] = 5 - hi; order[2] = lo; order[3] = 1 - lo; this.run(); share = 0.5; }
    let rest = 0;
    for (let k = 1; k < heads; k += 1) rest += 1 / (1 + Math.exp(-logits[k]! * share));
    return 1 / (1 + Math.exp(-logits[0]! * share)) + (alpha * rest) / (heads - 1);
  }

  private run(): void {
    const { net, h, g, col, x, order, logits } = this; const { d, h1, h2, heads, w1, w2, w3, b3 } = net;
    // Few places in a sum are above zero: list them first, then add up only their weights.
    let n = 0;
    for (let s = 0; s < 4; s += 1) {
      const k = order[s]!, a = this.from[k]!, ao = this.at[k]!, b = this.plus[k]!, bo = this.plusAt[k]!, w = s * d;
      for (let i = 0; i < d; i += 1) { const v = a[ao + i]! + b[bo + i]!; if (v > 0) { col[n] = (w + i) * h1; x[n] = v; n += 1; } }
    }
    h.set(net.b1); layer(w1, h, h1, col, x, n);
    n = 0; for (let i = 0; i < h1; i += 1) { const v = h[i]!; if (v > 0) { col[n] = i * h2; x[n] = v; n += 1; } }
    g.set(net.b2); layer(w2, g, h2, col, x, n);
    n = 0; for (let i = 0; i < h2; i += 1) { const v = g[i]!; if (v > 0) { col[n] = i * heads; x[n] = v; n += 1; } }
    for (let i = 0; i < heads; i += 1) logits[i]! += b3[i]!;
    for (let j = 0; j < n; j += 1) { const c = col[j]!, v = x[j]!; for (let i = 0; i < heads; i += 1) logits[i]! += w3[c + i]! * v; }
  }

  // The worth of a finished game with this many cards left.
  finished(left: number, alpha: number): number {
    const { heads } = this.net; let rest = 0;
    for (let k = 1; k < heads; k += 1) if (left <= CUTS[k]!) rest += 1;
    return (left <= CUTS[0]! ? 1 : 0) + (alpha * rest) / (heads - 1);
  }
}

// out += the n listed inputs times their weights, four at a time.
function layer(w: Float32Array, out: Float32Array, size: number, col: Int32Array, x: Float64Array, n: number): void {
  for (let j = n; j < n + 3; j += 1) { col[j] = 0; x[j] = 0; }
  for (let j = 0; j < n; j += 4) {
    const c0 = col[j]!, c1 = col[j + 1]!, c2 = col[j + 2]!, c3 = col[j + 3]!, x0 = x[j]!, x1 = x[j + 1]!, x2 = x[j + 2]!, x3 = x[j + 3]!;
    for (let i = 0; i < size; i += 1) out[i]! += w[c0 + i]! * x0 + w[c1 + i]! * x1 + w[c2 + i]! * x2 + w[c3 + i]! * x3;
  }
}

// A position with the sum of each pile, and of each card (by kind of pile) as if it were a top. After a play the cards' sums are only brought up to date where
// they are asked for (`late` is what is still to be done); after a draw, all of them.
export class Node {
  private constructor(readonly p: Pos, readonly pile: Int32Array, private tab: Int32Array, private late: readonly [Change, Change] | null) {}

  static of(e: Eval, p: Pos): Node {
    const { d } = e.net; const pile = new Int32Array(4 * d), tab = new Int32Array(2 * TOPS * d);
    for (let c = 2; c < 100; c += 1) if (p.up[c] !== GONE) { e.full(p.up, c, tab, c * d); e.full(p.down, 101 - c, tab, (202 - c) * d); }
    for (let k = 0; k < 4; k += 1) e.full(p.view(k), seenTop(p.top[k]!, k), pile, k * d);
    return new Node(p.copy(), pile, tab, null);
  }
  // The sum of a card seen as top t on kind s, written to `to`.
  sum(e: Eval, s: number, t: number, to: Int32Array, b: number): void {
    const { d } = e.net, a = (s * TOPS + t) * d;
    if (this.late) e.apply(this.tab, a, to, b, t, this.late[s]!); else for (let i = 0; i < d; i += 1) to[b + i] = this.tab[a + i]!;
  }
  private piles(e: Eval, c: number, to: number): [Change, Change] {
    const { p, pile } = this, { d } = e.net;
    const ch: [Change, Change] = [change(p.up, c, to), change(p.down, 101 - c, to)];
    for (let k = 0; k < 4; k += 1) e.apply(pile, k * d, pile, k * d, seenTop(p.top[k]!, k), ch[k >> 1]!);
    return ch;
  }
  // The position after a draw. `spare` is an old table to write over, if there is one.
  drawn(e: Eval, c: number, spare: Int32Array | undefined): Node {
    const { d } = e.net; const n = new Node(this.p.copy(), this.pile.slice(), spare ?? new Int32Array(2 * TOPS * d), null);
    const ch = n.piles(e, c, HAND);
    for (let s = 0; s < 2; s += 1) for (let t = 2; t < 100; t += 1) {
      if (this.p.view(s * 2)[t] === GONE) continue;
      const at = (s * TOPS + t) * d;
      if (this.late) { e.apply(this.tab, at, n.tab, at, t, this.late[s]!); e.apply(n.tab, at, n.tab, at, t, ch[s]!); } else e.apply(this.tab, at, n.tab, at, t, ch[s]!);
    }
    n.p.draw(c); return n;
  }
  // The position after a play. It shares this one's table. Only for a position that has just been drawn to (or is fresh).
  played(e: Eval, c: number, k: number): Node {
    if (this.late) throw new Error('Two plays without a draw');
    const { d } = e.net; const n = new Node(this.p.copy(), this.pile.slice(), this.tab, null);
    n.late = n.piles(e, c, GONE);
    n.sum(e, k >> 1, seenTop(c, k), n.pile, k * d); n.p.play(c, k); return n;
  }
  table(): Int32Array { return this.tab; }
}
