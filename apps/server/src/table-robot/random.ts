// The small seeded source of chance of tools/tables/core/seat/src/rng.rs (splitmix64), in 32-bit halves because JavaScript has no quick 64-bit numbers.
const high = (a: number, b: number): number => {
  const al = a & 0xffff, ah = a >>> 16, bl = b & 0xffff, bh = b >>> 16;
  const mid = ah * bl + ((al * bl) >>> 16), other = al * bh + (mid & 0xffff);
  return (ah * bh + Math.floor(mid / 65536) + Math.floor(other / 65536)) >>> 0;
};
export interface Seed { hi: number; lo: number }

export class Random {
  private hi: number;
  private lo: number;
  constructor(seed: Seed) { this.hi = (seed.hi ^ 0x9e3779b9) >>> 0; this.lo = (seed.lo ^ 0x7f4a7c15) >>> 0; }
  next(): Seed {
    const sum = this.lo + 0x7f4a7c15;
    this.lo = sum >>> 0;
    this.hi = (this.hi + 0x9e3779b9 + (sum > 0xffffffff ? 1 : 0)) >>> 0;
    let hi = this.hi, lo = this.lo;
    const shift = (n: number): void => { lo = (lo ^ ((lo >>> n) | (hi << (32 - n)))) >>> 0; hi = (hi ^ (hi >>> n)) >>> 0; };
    const times = (h: number, l: number): void => { const top = (high(lo, l) + Math.imul(lo, h) + Math.imul(hi, l)) >>> 0; lo = Math.imul(lo, l) >>> 0; hi = top; };
    shift(30); times(0xbf58476d, 0x1ce4e5b9); shift(27); times(0x94d049bb, 0x133111eb); shift(31);
    return { hi, lo };
  }
  /** 0 to n-1. */
  below(n: number): number { return Math.floor((this.next().hi * n) / 4294967296); }
  unit(): number { const { hi, lo } = this.next(); return (hi * 2097152 + (lo >>> 11)) / 9007199254740992; }
  shuffle<T>(v: T[]): void { for (let i = v.length - 1; i > 0; i -= 1) { const j = this.below(i + 1); const x = v[i]!; v[i] = v[j]!; v[j] = x; } }
}
