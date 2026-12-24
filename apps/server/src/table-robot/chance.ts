// The chance that the partner holds each unseen card, from what a seat may know (tools/tables/value/brain/src/chance.rs, for two players).
// A robot's marks are exact. A person's may be late, partial or missing: seven ways of marking, each weighed by how well it explains the marks so far.
import { Random } from './random.js';
import { Reach, WILD, took, type Public, type Settings, type View, type World } from './table.js';
const f = Math.fround;

const CHOOSE: Float64Array[] = []; for (let n = 0; n < 128; n += 1) { const r = new Float64Array(12); r[0] = 1; for (let k = 1; k < 12; k += 1) r[k] = n === 0 ? 0 : CHOOSE[n - 1]![k - 1]! + CHOOSE[n - 1]![k]!; CHOOSE.push(r); }
const choose = (n: number, k: number): number => (k > n ? 0 : CHOOSE[n]![k]!);
/** Ways a person may mark: how many deeds late, and whether an empty pile may mean a level not ticked. The seventh is silence. */
export const LATE = [0, 0, 1, 1, 3, 3], PARTIAL = [false, true, false, true, false, true];
export const SILENT = 6;
const PRIOR = [0.2, 0.15, 0.2, 0.05, 0.15, 0.05, 0.2];
const HELD = 1, PLAYED = 2;
/** Each wild card still out has a place of its own after the numbers, from here on. Which is which means nothing. */
export const WILD_SLOT = 101;
/** Cards less likely to be held than the others, with their odds against theirs. */
export type Rare = { card: number; odds: number }[];

const waysToTake = (rare: Rare): Float64Array => { const a = new Float64Array(12); a[0] = 1; for (const x of rare) for (let i = 11; i >= 1; i -= 1) a[i] = a[i]! + x.odds * a[i - 1]!; return a; };
const handsOf = (sums: Float64Array, n: number, k: number): number => { let s = 0; for (let i = 0; i <= Math.min(k, 11); i += 1) s += sums[i] === 0 ? 0 : sums[i]! * choose(n, k - i); return s; };
const kind = new Uint8Array(128), size = new Int32Array(17), own = new Float64Array(17);

/** Which needed marks a card earns (bits), or 16 if holding it would have shown a higher mark. */
function earns(reach: Reach, c: number, tops: readonly number[], marks: readonly number[], partial: boolean): number {
  let m = 0;
  for (let p = 0; p < 4; p += 1) { const g = reach.grade(c, tops[p]!, p); if (g > marks[p]! && !(partial && marks[p] === 0)) return 16; if (g > 0 && g === marks[p]) m |= 1 << p; }
  return m;
}
const needed = (marks: readonly number[]): number => (marks[0]! > 0 ? 1 : 0) | (marks[1]! > 0 ? 2 : 0) | (marks[2]! > 0 ? 4 : 0) | (marks[3]! > 0 ? 8 : 0);

/** The share of all k-card hands out of `unseen` that fit these marks, and with `odds`, each card's chance to be in a hand that fits. */
export function fit(reach: Reach, unseen: readonly number[], k: number, tops: readonly number[], marks: readonly number[], partial: boolean, rare: Rare, odds: Float32Array | null): number {
  size.fill(0); own.fill(0); for (const c of unseen) { const m = earns(reach, c, tops, marks, partial); kind[c] = m; size[m]! += 1; }
  const need = needed(marks); let all = 0; const single = new Float64Array(rare.length); for (const x of rare) size[kind[x.card]!]! -= 1;
  for (let s = 0; s < 16; s += 1) {
    if (s & ~need) continue; let free = 0, bits = 0; for (let m = 0; m < 16; m += 1) if ((m & s) === 0) free += size[m]!; for (let b = s; b; b &= b - 1) bits += 1; const sign = bits % 2 === 1 ? -1 : 1;
    if (rare.length === 0) { all += sign * choose(free, k); if (odds && k > 0 && free > 0) { const one = sign * choose(free - 1, k - 1); for (let m = 0; m < 16; m += 1) if ((m & s) === 0) own[m]! += one; } continue; }
    const fits = (c: number): boolean => kind[c]! < 16 && (kind[c]! & s) === 0; const sums = waysToTake(rare.filter((x) => fits(x.card))); all += sign * handsOf(sums, free, k);
    if (odds && k > 0) {
      if (free > 0) { const one = sign * handsOf(sums, free - 1, k - 1); for (let m = 0; m < 16; m += 1) if ((m & s) === 0) own[m]! += one; }
      rare.forEach((x, i) => { if (fits(x.card) && x.odds > 0) single[i]! += sign * x.odds * handsOf(waysToTake(rare.filter((y, j) => j !== i && fits(y.card))), free, k - 1); });
    }
  }
  const every = rare.length === 0 ? choose(unseen.length, k) : handsOf(waysToTake(rare), unseen.length - rare.length, k);
  if (rare.length === 0 ? all < 0.5 : every <= 0 || all <= 1e-13 * every) return 0;
  if (odds) { odds.fill(0); for (const c of unseen) odds[c] = own[kind[c]!]! / all; rare.forEach((x, i) => { odds[x.card] = single[i]! / all; }); }
  return all / every;
}

/** Every way to take `count` cards that together earn all the needed marks, by the product of the cards' odds: for dealing hands exactly as likely as they are. */
class Hands {
  private readonly rows: Float64Array;
  private readonly cards: { card: number; odds: number; earns: number }[];
  private readonly count: number;
  constructor(cards: { card: number; odds: number; earns: number }[], count: number, need: number) {
    this.cards = cards; this.count = count;
    const n = cards.length, rows = this.rows = new Float64Array((n + 1) * 192); rows[n * 192 + need] = 1;
    for (let i = n - 1; i >= 0; i -= 1) { const { odds, earns: e } = cards[i]!; for (let k = 0; k <= Math.min(count, n - i); k += 1) for (let m = 0; m < 16; m += 1) if ((m & ~need) === 0) rows[i * 192 + k * 16 + m] = rows[(i + 1) * 192 + k * 16 + m]! + (k > 0 ? odds * rows[(i + 1) * 192 + (k - 1) * 16 + (m | e)]! : 0); }
  }
  get total(): number { return this.rows[this.count * 16]!; }
  pick(rng: Random): Set<number> {
    const out = new Set<number>(); let k = this.count, m = 0;
    for (let i = 0; i < this.cards.length && k > 0; i += 1) { const { card, odds, earns: e } = this.cards[i]!; const skip = this.rows[(i + 1) * 192 + k * 16 + m]!, take = odds * this.rows[(i + 1) * 192 + (k - 1) * 16 + (m | e)]!; if (take > 0 && (skip <= 0 || rng.unit() * (skip + take) < take)) { out.add(card); k -= 1; m |= e; } }
    return out;
  }
}

export interface Heard { odds: Float32Array; ways: Float64Array; inPile: number[] }
/** Follows one seat's view through a game. It can be brought up to date at every move or once; the result is the same. */
export class Ears {
  private at = 0;
  private next = 0;
  private place = new Uint8Array(128);
  private log = new Float64Array(7);
  private about = new Float64Array(7);
  private wildsHeld = 0;
  private wildsGone = 0;
  /** Cards I traded away and have not seen since (a wild one only until I draw a wild card or the partner plays one: it may be mine), each with the share of the partner's hand that was drawn later. */
  private given: { card: number; newer: number }[] = [];

  copy(): Ears { const e = new Ears(); e.at = this.at; e.next = this.next; e.place = this.place.slice(); e.wildsHeld = this.wildsHeld; e.wildsGone = this.wildsGone; e.log = this.log.slice(); e.about = this.about.slice(); e.given = this.given.map((x) => ({ ...x })); return e; }
  /** For the partner in a guessed table: ears that know this view's cards and have come to `log` about how I mark, without going through the past. */
  static assumed(v: View, log: Float64Array): Ears { const e = new Ears(); e.at = v.public.past.length; e.next = v.mine.length; e.log = log.slice(); for (const c of v.hand) e.hold(c); for (const m of v.public.past) if (m.deed === 'play') { if (m.card === WILD) e.wildsGone += 1; else e.place[m.card] = PLAYED; } return e; }
  private hold(c: number): void { if (c === WILD) this.wildsHeld += 1; else this.place[c] = HELD; }
  /** The same judgement about my own marks, as the partner must roughly make it. */
  get aboutMe(): Float64Array { return this.about; }
  static ways(log: Float64Array): Float64Array { let top = -Infinity, sum = 0; for (const x of log) if (x > top) top = x; const w = new Float64Array(7); for (let i = 0; i < 7; i += 1) { w[i] = PRIOR[i]! * Math.exp(log[i]! - top); sum += w[i]!; } for (let i = 0; i < 7; i += 1) w[i] = w[i]! / sum; return w; }

  /** The cards not played and not mine, lowest first; with `mine` those in my hand too. */
  private unseen(s: Settings, mine: boolean): number[] { const out: number[] = []; for (let c = s.lo; c <= s.hi; c += 1) if (this.place[c] === 0 || (mine && this.place[c] === HELD)) out.push(c); const wild = s.wilds - this.wildsGone - (mine ? 0 : this.wildsHeld); for (let i = 0; i < wild; i += 1) out.push(WILD_SLOT + i); return out; }
  /** The cards I traded away, by place: the first wild ones out stand for mine. */
  private givenSlots(): { card: number; newer: number }[] { let wild = WILD_SLOT; return this.given.map((x) => (x.card === WILD ? { card: wild++, newer: x.newer } : x)); }
  private rare(): Rare { return this.givenSlots().filter((x) => x.newer < 1).map((x) => ({ card: x.card, odds: x.newer })); }

  hear(v: View): Heard {
    const g = v.public, set = g.settings, me = v.me, other = 1 - me, reach = Reach.of(set), last = g.past.length - 1; const person = g.people[other]! && !set.silent, iAm = g.people[me]! && !set.silent;
    for (; this.at <= last; this.at += 1) {
      const t = this.at, m = g.past[t]!; const drew = m.seat === me || this.given.length === 0 ? 0 : took(g, t);
      if (drew > 0) for (const x of this.given) x.newer = 1 - (1 - x.newer) * (1 - drew / m.sizes[other]!);
      if (m.deed === 'play') { if (m.card === WILD) { this.wildsGone += 1; if (m.seat === me) this.wildsHeld -= 1; } else this.place[m.card] = PLAYED; if (this.given.length && (m.card !== WILD || m.seat !== me)) this.given = this.given.filter((x) => x.card !== m.card); }
      while (this.next < v.mine.length && v.mine[this.next]!.at === t) { const e = v.mine[this.next]!; for (const c of e.drew) { this.hold(c); if (this.given.length) this.given = this.given.filter((x) => x.card !== c); } if (e.gave !== null) { if (e.gave === WILD) this.wildsHeld -= 1; else this.place[e.gave] = 0; this.given.push({ card: e.gave, newer: 0 }); } this.next += 1; }
      if (m.phase !== 'playing') continue;
      // Neighbouring looks say much the same, so each counts for half.
      if (person && m.turn === me) { const u = this.unseen(set, false), rare = this.rare(); for (let w = 0; w < 7; w += 1) this.log[w]! += 0.5 * Math.log(Math.max(this.explains(g, reach, w, t, other, u, rare, null), 1e-5)); }
      if (iAm && m.turn === other) { const u = this.unseen(set, true); for (let w = 0; w < 7; w += 1) this.about[w]! += 0.5 * Math.log(Math.max(this.explains(g, reach, w, t, me, u, [], null), 1e-5)); }
    }
    const m = g.past[last]!, k = m.sizes[other]!, u = this.unseen(set, false), rare = this.rare(); let odds = new Float32Array(128), ways: Float64Array = new Float64Array(7);
    const even = (o: Float32Array): void => { if (rare.length === 0 || fit(reach, u, k, m.tops, [0, 0, 0, 0], true, rare, o) === 0) { o.fill(0); const flat = f(k / Math.max(u.length, 1)); for (const c of u) o[c] = flat; } };
    if (!g.people[other] || set.silent) { ways[0] = 1; if (set.silent || m.turn === other || m.phase !== 'playing' || fit(reach, u, k, m.tops, m.marks[other]!, false, rare, odds) === 0) even(odds); }
    else {
      ways = Ears.ways(this.log); const o = new Float32Array(128);
      for (let w = 0; w < 7; w += 1) { if (ways[w]! < 0.01) continue; o.fill(0); if (this.explains(g, reach, w, last, other, u, rare, o) <= 0 || o.every((x) => x === 0)) even(o); const share = f(ways[w]!); for (const c of u) odds[c] = odds[c]! + f(share * o[c]!); }
    }
    if (k === 0) odds = new Float32Array(128);
    return { odds, ways, inPile: this.givenSlots().filter((x) => k === 0 || x.newer === 0).map((x) => x.card) };
  }

  /** How likely the marks at moment t are if seat `who` marks in way w. Leaves `odds` empty where the marks say nothing about the hand now. */
  private explains(g: Public, reach: Reach, w: number, t: number, who: number, unseen: readonly number[], rare: Rare, odds: Float32Array | null): number {
    const m = g.past[t]!, shown = m.marks[who]!, blank = shown[0] === 0 && shown[1] === 0 && shown[2] === 0 && shown[3] === 0; if (w === SILENT) return blank ? 1 : 1e-5;
    const then = Math.max(0, t - LATE[w]!); for (let i = then; i <= t; i += 1) if (g.past[i]!.turn === who) return blank ? 1 : 1e-5;
    const k = m.sizes[who]!; if (unseen.length < k) return 0; let left = 1; if (PARTIAL[w]) { let n = 0; for (const l of shown) if (l === 0) n += 1; left = [1, 0.6, 0.6 * 0.6, 0.6 * 0.6 * 0.6, 0.6 * 0.6 * (0.6 * 0.6)][n]!; }
    return fit(reach, unseen, k, g.past[then]!.tops, shown, PARTIAL[w]!, rare, odds) * left;
  }

  /** Possible tables: a way of marking in proportion to how well it explains the partner's marks, then any hand that fits the marks now. */
  worlds(v: View, ways: Float64Array, n: number, rng: Random): { world: World; way: number }[] {
    const g = v.public, me = v.me, other = 1 - me, t = g.past.length - 1, m = g.past[t]!, k = m.sizes[other]!, reach = Reach.of(g.settings), unseen = this.unseen(g.settings, false); const made: (Hands | undefined)[] = []; const out = [];
    const given = this.givenSlots(), real = (c: number): number => (c >= WILD_SLOT ? WILD : c); const odds = (c: number): number => given.find((x) => x.card === c)?.newer ?? 1; const free = (): Hands => new Hands(unseen.map((card) => ({ card, odds: odds(card), earns: 0 })), k, 0);
    const build = (w: number): Hands => {
      if (w === SILENT) return free(); const then = Math.max(0, t - LATE[w]!); for (let i = then; i <= t; i += 1) if (g.past[i]!.turn === other) return free();
      const tops = g.past[then]!.tops, marks = m.marks[other]!; const cards = []; for (const card of unseen) { const e = earns(reach, card, tops, marks, PARTIAL[w]!); if (e < 16) cards.push({ card, odds: odds(card), earns: e }); }
      const h = new Hands(cards, k, needed(marks)); return h.total < 1e-9 ? free() : h;
    };
    for (let j = 0; j < n; j += 1) {
      let r = rng.unit(), way = SILENT; for (let i = 0; i < 7; i += 1) { r -= ways[i]!; if (r < 0) { way = i; break; } }
      const held = (made[way] ??= build(way)).pick(rng); const pile = unseen.filter((c) => !held.has(c)).map(real); rng.shuffle(pile); const hands: number[][] = [[], []]; hands[me] = v.hand.slice(); hands[other] = unseen.filter((c) => held.has(c)).map(real); out.push({ world: { hands, pile }, way });
    }
    return out;
  }
}
