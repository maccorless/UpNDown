// The value network (tools/tables/value/brain/src/net.rs), read from its 8-bit file. For each pile a sum of learned rows, one for each card still in the
// game; the four sums and some plain numbers go through two small layers to eight chances: that the game ends with at most 0, 1, 3, 6, 12, 20, 35, 55
// cards left. Arithmetic is rounded to 32 bits where the Rust version does so, so that both choose the same moves.
const f = Math.fround;
export const D = 64, H1 = 64, H2 = 32, HEADS = 8, PLAIN = 64;
const CODES = 15, NEAR = 13, RESTS = 16, MARKS = 16, WILDS = 25, IN = 4 * D + PLAIN, PER_TOP = 98 * CODES + 1, TOPS = 99, REST_ROW = PER_TOP - 1;
export const CUTS = [0, 1, 3, 6, 12, 20, 35, 55];
/** Where a card is: played, in my hand, or unseen in one of four grades (2 to 5) of the chance that the partner holds it. */
export const GONE = 0, MINE = 1, IN_PILE = 1;
const T03 = f(0.03), T12 = f(0.12), T40 = f(0.4), T70 = f(0.7);
export const grade = (p: number): number => (p < T03 ? 2 : p < T12 ? 3 : p < T40 ? 4 : 5);
/** The row for the partner's mark: its level, whether the partner is a person, and whether my action moved the pile since. */
export const markRow = (level: number, person: boolean, moved: boolean): number => level + (person ? 4 : 0) + (moved ? 8 : 0);
/** The row for the wild cards: how many I hold and how many are still out. */
export const wildRow = (mine: number, out: number): number => 5 * Math.min(mine, 4) + Math.min(out, 4);
/** The row in the second table for an unseen card with three or more players: the chance that anybody holds it, and that the next player does. */
export const nearCode = (anyone: number, next: number): number => 2 + 4 * (anyone < T40 ? 0 : anyone < T70 ? 1 : 2) + grade(next) - 2;
export const seenTop = (top: number, pile: number): number => (pile < 2 ? top : 101 - top);

/** One position but for its four sums. Cards by place, as an up pile sees them (0) and as a down pile does (1). */
export interface Position { tops: ArrayLike<number>; marks: ArrayLike<number>; /** -1 with no wild cards in the deck, otherwise the row. */ wild: number; plain: Float32Array; /** With three or more players, the rows for the marks of those after the next one. */ rest?: ArrayLike<number> }

export class Net {
  private readonly rows: Float32Array;
  private readonly near: Float32Array;
  private readonly marks: Float32Array;
  private readonly rest: Float32Array;
  private readonly wild: Float32Array;
  private readonly cols: Float32Array;
  private readonly b1: Float32Array;
  private readonly w2: Float32Array;
  private readonly b2: Float32Array;
  private readonly w3: Float32Array;
  private readonly b3: Float32Array;
  private readonly h = new Float32Array(H1);
  private readonly g = new Float32Array(H2);

  constructor(file: Uint8Array) {
    const bytes = file.slice(); const head = new Uint32Array(bytes.buffer, 0, 10); const want = [0x39424154, D, H1, H2, HEADS, CODES, PLAIN, NEAR, RESTS, WILDS];
    if (bytes.length !== this.size() || want.some((x, i) => head[i] !== x)) throw new Error('not a table network of this kind');
    let at = 40; const floats = (n: number): Float32Array => { const v = new Float32Array(bytes.buffer, at, n).slice(); at += 4 * n; return v; };
    const big = floats(D), small = floats(D); this.marks = floats(MARKS * D); this.rest = floats(RESTS * D); this.wild = floats(WILDS * D);
    const w1 = floats(IN * H1); this.b1 = floats(H1); this.w2 = floats(H1 * H2); this.b2 = floats(H2); this.w3 = floats(H2 * HEADS); this.b3 = floats(HEADS);
    this.cols = new Float32Array(IN * H1); for (let o = 0; o < H1; o += 1) for (let i = 0; i < IN; i += 1) this.cols[i * H1 + o] = w1[o * IN + i]!;
    // The size a row's byte stands for: 256 steps of about 6% each.
    const sizes = Float32Array.from({ length: 256 }, (_, b) => { let a = f(1.06), r = 1; for (let n = b; ;) { if (n & 1) r = f(r * a); n >>= 1; if (n === 0) break; a = f(a * a); } return f(f(1e-5) * r); });
    const signed = new Int8Array(bytes.buffer);
    const table = (rows: number, scale: Float32Array): Float32Array => { const out = new Float32Array(rows * D); for (let r = 0, o = 0; r < rows; r += 1) { const s = sizes[bytes[at]!]!; at += 1; for (let i = 0; i < D; i += 1, o += 1, at += 1) out[o] = f(f(signed[at]! * scale[i]!) * s); } return out; };
    this.rows = table(TOPS * PER_TOP, big); this.near = table(200 * NEAR, small);
  }
  private size(): number { return 40 + 4 * (2 * D + MARKS * D + RESTS * D + WILDS * D + IN * H1 + H1 + H1 * H2 + H2 + H2 * HEADS + HEADS) + (TOPS * PER_TOP + 200 * NEAR) * (D + 1); }

  // The loops below are written out in eights and sixteens because the robot spends nearly all its time in them.
  private add(a: Float32Array, table: Float32Array, row: number): void { for (let i = 0, r = row * D; i < D; i += 8, r += 8) { a[i + 0] = a[i + 0]! + table[r + 0]!; a[i + 1] = a[i + 1]! + table[r + 1]!; a[i + 2] = a[i + 2]! + table[r + 2]!; a[i + 3] = a[i + 3]! + table[r + 3]!; a[i + 4] = a[i + 4]! + table[r + 4]!; a[i + 5] = a[i + 5]! + table[r + 5]!; a[i + 6] = a[i + 6]! + table[r + 6]!; a[i + 7] = a[i + 7]! + table[r + 7]!; } }
  private sub(a: Float32Array, table: Float32Array, row: number): void { for (let i = 0, r = row * D; i < D; i += 8, r += 8) { a[i + 0] = a[i + 0]! - table[r + 0]!; a[i + 1] = a[i + 1]! - table[r + 1]!; a[i + 2] = a[i + 2]! - table[r + 2]!; a[i + 3] = a[i + 3]! - table[r + 3]!; a[i + 4] = a[i + 4]! - table[r + 4]!; a[i + 5] = a[i + 5]! - table[r + 5]!; a[i + 6] = a[i + 6]! - table[r + 6]!; a[i + 7] = a[i + 7]! - table[r + 7]!; } }
  private row(top: number, card: number, own: number, above: number): number { return (top - 1) * PER_TOP + (card - 2) * CODES + (own - 1) * 3 + (above < 2 ? above : 2); }
  /** One pile's sum, without the marks, into `a`. */
  full(a: Float32Array, v: Uint8Array, near: Uint8Array | null, top: number): void {
    const { rows } = this; a.set(rows.subarray(((top - 1) * PER_TOP + REST_ROW) * D, ((top - 1) * PER_TOP + REST_ROW + 1) * D));
    for (let c = 2; c < 100; c += 1) if (v[c] !== 0) this.add(a, rows, this.row(top, c, v[c]!, v[c + 10]!));
    if (near) for (let c = 2; c < 100; c += 1) if (near[c] !== 0) this.add(a, this.near, (c + 100 - top) * NEAR + near[c]! - 1);
  }
  /** Takes card c out of a sum (v is the position before). */
  without(a: Float32Array, v: Uint8Array, top: number, c: number): void {
    this.sub(a, this.rows, this.row(top, c, v[c]!, v[c + 10]!));
    if (c >= 12 && v[c - 10] !== 0) { this.sub(a, this.rows, this.row(top, c - 10, v[c - 10]!, v[c]!)); this.add(a, this.rows, this.row(top, c - 10, v[c - 10]!, GONE)); }
  }
  /** Puts card c, which `without` took out, back in the draw pile, where it surely is. */
  intoPile(a: Float32Array, v: Uint8Array, top: number, c: number): void {
    this.add(a, this.rows, this.row(top, c, 2, v[c + 10]!)); this.add(a, this.near, (c + 100 - top) * NEAR + IN_PILE - 1);
    if (c >= 12 && v[c - 10] !== 0) { this.sub(a, this.rows, this.row(top, c - 10, v[c - 10]!, GONE)); this.add(a, this.rows, this.row(top, c - 10, v[c - 10]!, 2)); }
  }
  private take(i: number, v: number): void { const { h, cols } = this; for (let j = 0, c = i * H1; j < H1; j += 8, c += 8) { h[j + 0] = cols[c + 0]! * v + h[j + 0]!; h[j + 1] = cols[c + 1]! * v + h[j + 1]!; h[j + 2] = cols[c + 2]! * v + h[j + 2]!; h[j + 3] = cols[c + 3]! * v + h[j + 3]!; h[j + 4] = cols[c + 4]! * v + h[j + 4]!; h[j + 5] = cols[c + 5]! * v + h[j + 5]!; h[j + 6] = cols[c + 6]! * v + h[j + 6]!; h[j + 7] = cols[c + 7]! * v + h[j + 7]!; } }
  private dot(a: Float32Array, at: number, b: Float32Array, n: number): number {
    // Sixteen sums side by side, as the Rust version keeps them, then added up in order.
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, s5 = 0, s6 = 0, s7 = 0, s8 = 0, s9 = 0, s10 = 0, s11 = 0, s12 = 0, s13 = 0, s14 = 0, s15 = 0;
    for (let i = 0, r = at; i < n; i += 16, r += 16) { s0 = f(a[r + 0]! * b[i + 0]! + s0); s1 = f(a[r + 1]! * b[i + 1]! + s1); s2 = f(a[r + 2]! * b[i + 2]! + s2); s3 = f(a[r + 3]! * b[i + 3]! + s3); s4 = f(a[r + 4]! * b[i + 4]! + s4); s5 = f(a[r + 5]! * b[i + 5]! + s5); s6 = f(a[r + 6]! * b[i + 6]! + s6); s7 = f(a[r + 7]! * b[i + 7]! + s7); s8 = f(a[r + 8]! * b[i + 8]! + s8); s9 = f(a[r + 9]! * b[i + 9]! + s9); s10 = f(a[r + 10]! * b[i + 10]! + s10); s11 = f(a[r + 11]! * b[i + 11]! + s11); s12 = f(a[r + 12]! * b[i + 12]! + s12); s13 = f(a[r + 13]! * b[i + 13]! + s13); s14 = f(a[r + 14]! * b[i + 14]! + s14); s15 = f(a[r + 15]! * b[i + 15]! + s15); }
    return f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(s0 + s1) + s2) + s3) + s4) + s5) + s6) + s7) + s8) + s9) + s10) + s11) + s12) + s13) + s14) + s15);
  }
  /** The chances from the four sums (by pile) and the rest of the position. */
  heads(sums: readonly Float32Array[], q: Position): Float32Array {
    const { h, g, marks, rest, wild } = this, t = q.tops; h.set(this.b1);
    // Within a kind, the pile that has moved less comes first.
    const order = [t[0]! <= t[1]! ? 0 : 1, t[0]! <= t[1]! ? 1 : 0, t[2]! >= t[3]! ? 2 : 3, t[2]! >= t[3]! ? 3 : 2];
    for (let slot = 0; slot < 4; slot += 1) { const k = order[slot]!, a = sums[k]!, m = q.marks[k]! * D, w = q.wild * D, r = q.rest ? q.rest[k]! * D : -1; for (let i = 0; i < D; i += 1) { let x = f(a[i]! + marks[m + i]!); if (r >= 0) x = f(x + rest[r + i]!); if (w >= 0) x = f(x + wild[w + i]!); if (x > 0) this.take(slot * D + i, x); } }
    for (let i = 0; i < PLAIN; i += 1) if (q.plain[i] !== 0) this.take(4 * D + i, q.plain[i]!);
    for (let j = 0; j < H1; j += 1) if (!(h[j]! > 0)) h[j] = 0;
    for (let o = 0; o < H2; o += 1) { const x = f(this.dot(this.w2, o * H1, h, H1) + this.b2[o]!); g[o] = x > 0 ? x : 0; }
    const out = new Float32Array(HEADS); for (let o = 0; o < HEADS; o += 1) { const x = f(this.dot(this.w3, o * H2, g, H2) + this.b3[o]!); out[o] = f(1 / f(1 + f(Math.exp(-x)))); } return out;
  }
}
