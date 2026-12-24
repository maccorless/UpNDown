// The robot for three to six players (tools/tables/value/brain/src/chance.rs and play.rs): the network judges the position after each action and it takes the
// best. It does not try moves in possible tables, as the robot for two does. It is given a View and nothing else.
import { Ears, LATE, PARTIAL, SILENT, WILD_SLOT, fit, type Rare } from './chance.js';
import { D, GONE, IN_PILE, MINE, Net, PLAIN, grade, markRow, nearCode, seenTop, wildRow } from './net.js';
import { best, ended, worth, type Choice, type Decision } from './robot.js';
import { Reach, WILD, allows, canEnd, canSkip, canTrade, cardsLeft, landed, legal, now, required, skipLoses, took, tradesThisTurn, wildsLeft, type Public, type View } from './table.js';
const f = Math.fround;

interface Heard { /** The chance that anybody else holds each card, and that the next player does. */ odds: Float32Array; next: Float32Array; /** The other seats in turn order, those with cards first. */ order: number[]; /** For each seat, the share of each way of marking. */ ways: Float64Array[]; inPile: number[] }

/** How likely the marks at moment t are if seat `who` marks in way w. Leaves `odds` empty where the marks say nothing about the hand now. */
function explains(g: Public, reach: Reach, w: number, t: number, who: number, unseen: readonly number[], rare: Rare, odds: Float32Array | null): number {
  const m = g.past[t]!, shown = m.marks[who]!, blank = shown.every((x) => x === 0); if (w === SILENT) return blank ? 1 : 1e-5;
  const then = Math.max(0, t - LATE[w]!); for (let i = then; i <= t; i += 1) if (g.past[i]!.turn === who) return blank ? 1 : 1e-5;
  const k = m.sizes[who]!; if (unseen.length < k) return 0; let left = 1; if (PARTIAL[w]) for (const l of shown) if (l === 0) left *= 0.6;
  return fit(reach, unseen, k, g.past[then]!.tops, shown, PARTIAL[w]!, rare, odds) * left;
}

/** Makes the chances of several hands, each counted alone, agree: over all hands and the draw pile every card comes to 1, and every hand to its size. */
function agree(alone: Float32Array[], sizes: readonly number[], draw: number, cards: readonly number[]): void {
  const a = alone.map((o) => Float64Array.from(cards, (c) => { const p = Math.min(o[c]!, 1 - 1e-6); return p / (1 - p); })); a.push(new Float64Array(cards.length).fill(draw > 0 ? 1 : 0)); const want = [...sizes, draw];
  for (let round = 0; round < 40; round += 1) {
    for (let i = 0; i < cards.length; i += 1) { let sum = 0; for (const r of a) sum += r[i]!; a.forEach((r, j) => { r[i] = sum > 0 ? r[i]! / sum : want[j]! / cards.length; }); }
    let off = 0; a.forEach((r, j) => { let sum = 0; for (const x of r) sum += x; off = Math.max(off, Math.abs(sum - want[j]!)); if (sum > 0) { const by = want[j]! / sum; for (let i = 0; i < r.length; i += 1) r[i] = r[i]! * by; } }); if (off < 0.003) break;
  }
  alone.forEach((o, j) => cards.forEach((c, i) => { o[c] = Math.min(a[j]![i]!, 1); }));
}

/** What the marks so far tell this seat about who holds what. */
function hear(v: View): Heard {
  const g = v.public, set = g.settings, me = v.me, n = g.people.length, last = g.past.length - 1, m = g.past[last]!, reach = Reach.of(set);
  const all = Array.from({ length: n - 1 }, (_, i) => (me + 1 + i) % n), order = [...all.filter((s) => m.sizes[s]! > 0), ...all.filter((s) => m.sizes[s] === 0)]; const person = (s: number): boolean => g.people[s]! && !set.silent;
  // 1 in my hand, 2 played.
  const place = new Uint8Array(128); let wildsHeld = 0, wildsGone = 0, next = 0; const log = all.map(() => null).concat([null]).map(() => new Float64Array(7));
  // Cards I traded away and have not seen since (a wild one only until I draw a wild card or another seat plays one), with the share of each hand drawn later.
  let given: { card: number; newer: number[] }[] = [];
  const unseen = (): number[] => { const out: number[] = []; for (let c = set.lo; c <= set.hi; c += 1) if (place[c] === 0) out.push(c); for (let i = 0; i < set.wilds - wildsGone - wildsHeld; i += 1) out.push(WILD_SLOT + i); return out; };
  const slots = (): typeof given => { let wild = WILD_SLOT; return given.map((x) => (x.card === WILD ? { card: wild++, newer: x.newer } : x)); };
  const rareFor = (s: number, u: readonly number[]): Rare => (given.length === 0 ? [] : slots().filter((x) => x.newer[s]! < 1 && u.includes(x.card)).map((x) => ({ card: x.card, odds: x.newer[s]! })));
  for (let t = 0; t <= last; t += 1) {
    const q = g.past[t]!; if (q.seat !== me && given.length) { const drew = took(g, t); if (drew > 0) for (const x of given) x.newer[q.seat] = 1 - (1 - x.newer[q.seat]!) * (1 - drew / q.sizes[q.seat]!); }
    if (q.deed === 'play') { if (q.card === WILD) { wildsGone += 1; if (q.seat === me) wildsHeld -= 1; } else place[q.card] = 2; if (q.card !== WILD || q.seat !== me) given = given.filter((x) => x.card !== q.card); }
    for (; v.mine[next]?.at === t; next += 1) { const e = v.mine[next]!; for (const c of e.drew) { if (c === WILD) wildsHeld += 1; else place[c] = 1; given = given.filter((x) => x.card !== c); } if (e.gave !== null) { if (e.gave === WILD) wildsHeld -= 1; else place[e.gave] = 0; given.push({ card: e.gave, newer: Array<number>(n).fill(0) }); } }
    // Neighbouring looks say much the same, so each counts for half.
    if (q.turn === me && q.phase === 'playing') { const u = unseen(); for (const s of order) if (person(s)) { const rare = rareFor(s, u); for (let w = 0; w < 7; w += 1) log[s]![w]! += 0.5 * Math.log(Math.max(explains(g, reach, w, t, s, u, rare, null), 1e-5)); } }
  }
  const u = unseen(), ways: Float64Array[] = Array.from({ length: n }, () => new Float64Array(7)), each: Float32Array[] = [], sizes: number[] = [];
  for (const s of order) {
    const k = m.sizes[s]!, rare = rareFor(s, u), odds = new Float32Array(128);
    const even = (o: Float32Array): void => { if (rare.length === 0 || fit(reach, u, k, m.tops, [0, 0, 0, 0], true, rare, o) === 0) { o.fill(0); const flat = f(k / Math.max(u.length, 1)); for (const c of u) o[c] = flat; } };
    if (!person(s)) { ways[s]![0] = 1; if (set.silent || m.turn === s || m.phase !== 'playing' || fit(reach, u, k, m.tops, m.marks[s]!, false, rare, odds) === 0) even(odds); }
    else {
      ways[s] = Ears.ways(log[s]!); const o = new Float32Array(128);
      for (let w = 0; w < 7; w += 1) { if (ways[s]![w]! < 0.01) continue; o.fill(0); if (explains(g, reach, w, last, s, u, rare, o) <= 0 || o.every((x) => x === 0)) even(o); const share = f(ways[s]![w]!); for (const c of u) odds[c] = odds[c]! + f(share * o[c]!); }
    }
    if (k > 0) { each.push(odds); sizes.push(k); }
  }
  if (each.length > 1) agree(each, sizes, m.drawLeft, u);
  const first = each[0] ?? new Float32Array(128); let odds = first; if (each.length > 1) { odds = new Float32Array(128); for (const o of each) for (const c of u) odds[c] = odds[c]! + o[c]!; for (const c of u) odds[c] = Math.min(odds[c]!, 1); }
  return { odds, next: first, order, ways, inPile: slots().filter((x) => order.every((s) => m.sizes[s] === 0 || x.newer[s] === 0)).map((x) => x.card) };
}

const two = (): Uint8Array[] => [new Uint8Array(112), new Uint8Array(112)], four = (): Float32Array[] => [0, 1, 2, 3].map(() => new Float32Array(D));
/** The position after an action. `left` counts every card not yet played, `fits` my legal plays, `wilds` the wild cards in my hand. */
interface After { mine: number; left: number; played: number; fits: number; wilds: number; done?: boolean; skipped?: boolean; coming?: boolean; wildDown?: boolean }

/** Every action worth a thought with the network's opinion of what follows. Left out is the skip that loses at once. */
export function opinions(net: Net, v: View): Choice[] {
  const g = v.public, m = now(g), set = g.settings, me = v.me, n = g.people.length, heard = hear(v), { hand } = v, tops = m.tops, next = heard.order[0]!, rest = heard.order.slice(1), theirs = m.sizes[next]!, person = g.people[next]!;
  const need = required(set, m.drawLeft), left = cardsLeft(g), draw = m.drawLeft, traded = tradesThisTurn(g) > 0, myWilds = hand.filter((c) => c === WILD).length, wildsOut = wildsLeft(g) - myWilds, wildNow = set.wilds > 0 ? wildRow(myWilds, wildsOut) : -1, skips = set.skip !== 'off', swaps = set.trade !== 'off';
  const views = two(), nears = two(), without = two(), base = four(), less = four(), moved = four(), fresh = new Float32Array(D), plain = new Float32Array(PLAIN);
  const put = (to: Uint8Array[], c: number, w: number): void => { to[0]![c] = w; to[1]![101 - c] = w; };
  // Everything not played and not mine is unseen.
  const seen = new Uint8Array(128); for (const x of g.past) if (x.deed === 'play') seen[x.card] = 1; for (const c of hand) if (c !== WILD) { seen[c] = 1; put(views, c, MINE); }
  for (let c = set.lo; c <= set.hi; c += 1) if (!seen[c]) { put(views, c, grade(heard.odds[c]!)); put(nears, c, heard.inPile.includes(c) ? IN_PILE : nearCode(heard.odds[c]!, heard.next[c]!)); }
  const share = (is: (s: number) => boolean): number => f(rest.filter(is).length / rest.length);
  const describe = (a: After): void => {
    const x = plain, done = !!a.done || !!a.skipped; x.fill(0);
    x[0] = a.mine / 7; x[1] = theirs / 7; x[2] = draw / 84; x[3] = draw === 0 ? 1 : 0; x[4] = Math.min(draw, 20) / 20; x[5] = done ? 1 : 0; x[6] = done ? 0 : Math.max(0, need - a.played) / 2; x[7] = done ? 0 : Math.min(a.played, 8) / 4;
    x[8] = theirs === 0 ? 1 : 0; x[9] = a.mine === 0 ? 1 : 0; x[10] = person ? 1 : 0; x[11] = a.left / 98; x[12] = Math.min(a.left, 20) / 20; x[13] = need / 2; x[14] = heard.ways[next]![SILENT]!; x[15] = Math.min(a.fits, 12) / 8;
    x[16] = (n - 2) / 4; rest.forEach((s, i) => { x[17 + i] = m.sizes[s]! / 7; x[26] = x[26]! + f(f(heard.ways[s]![SILENT]!) / rest.length); }); x[21] = heard.order.filter((s) => m.sizes[s] === 0).length / 4;
    x[22] = (set.hand - 7) / 4; x[23] = set.minCards - 2; x[24] = set.refill ? 1 : 0; x[25] = f((set.hi - set.lo + 1) / 98) - 1; x[27] = share((s) => g.people[s]!);
    if (skips) {
      const row = a.skipped ? g.skipsInARow + 1 : a.played > m.played ? 0 : g.skipsInARow, toLoss = n - row;
      x[28] = set.skip === 'once' ? 1 : 0; x[29] = set.skip === 'unlimited' ? 1 : 0; x[30] = a.skipped && set.skip === 'once' ? 0 : allows(set.skip, g.skips[me]!) ? 1 : 0; x[31] = allows(set.skip, g.skips[next]!) ? 1 : 0; x[32] = share((s) => allows(set.skip, g.skips[s]!)); x[33] = row / 6; x[34] = toLoss === 1 ? 1 : 0; x[35] = toLoss === 2 ? 1 : 0; x[36] = a.skipped ? 1 : 0;
    }
    if (swaps) {
      const coming = a.coming ? 1 : 0; x[37] = set.trade === 'once' ? 1 : 0; x[38] = set.trade === 'unlimited' ? 1 : 0; x[39] = coming && set.trade === 'once' ? 0 : allows(set.trade, g.trades[me]!) ? 1 : 0; x[40] = allows(set.trade, g.trades[next]!) ? 1 : 0; x[41] = share((s) => allows(set.trade, g.trades[s]!));
      x[42] = !done && (traded || coming) ? 1 : 0; x[43] = coming; x[44] = Math.min(heard.inPile.length + coming, 14) / 7;
    }
    if (set.wilds > 0) {
      const mine = a.wilds, out = wildsOut + myWilds - mine - (a.wildDown ? 1 : 0); let held = 0; for (let i = 0; i < 4; i += 1) held = f(held + heard.next[WILD_SLOT + i]!);
      x[45] = set.wilds / 4; x[46] = mine / 4; x[47] = out / 4; x[48] = mine >= 1 ? 1 : 0; x[49] = mine >= 2 ? 1 : 0; x[50] = out >= 1 ? 1 : 0; x[51] = held; x[52] = Math.max(0, f(out - held)); x[53] = mine + out === 0 ? 1 : 0;
    }
  };
  // The strongest mark among the players after the next; "person" if no robot shows it.
  const far = (p: number, hasMoved: boolean): number => { const top = Math.max(...rest.map((s) => m.marks[s]![p]!)); return markRow(top, !rest.some((s) => !g.people[s] && m.marks[s]![p] === top), hasMoved); };
  const marks = [0, 1, 2, 3].map((p) => markRow(m.marks[next]![p]!, person, false)), others = [0, 1, 2, 3].map((p) => far(p, false)), top = tops.map(seenTop); for (let k = 0; k < 4; k += 1) net.full(base[k]!, views[k >> 1]!, nears[k >> 1]!, top[k]!);
  const fitsWithout = (c: number | null, t: readonly number[]): number => { let sum = 0; const skip = c === null ? -1 : hand.indexOf(c); hand.forEach((x, i) => { if (i !== skip) for (let k = 0; k < 4; k += 1) if (legal(x, t[k]!, k)) sum += 1; }); return sum; };
  const out: Choice[] = [], swapped: Choice[] = [], trading = canTrade(g);
  const judge = (sums: Float32Array[], action: Choice['action'], t: readonly number[], to: Choice[], wild = wildNow, r = marks, s = others): void => { to.push({ action, worth: worth(net.heads(sums, { tops: t, marks: r, rest: s, wild, plain })), over: false }); };
  for (const c of new Set(hand)) {
    const isWild = c === WILD, wilds = myWilds - (isWild ? 1 : 0), piles = [0, 1, 2, 3].filter((p) => legal(c, tops[p]!, p)); if (piles.length === 0 && !trading) continue;
    for (let k = 0; k < 4; k += 1) { less[k]!.set(base[k]!); if (!isWild) net.without(less[k]!, views[k >> 1]!, top[k]!, k < 2 ? c : 101 - c); } for (let d = 0; d < 2; d += 1) without[d]!.set(views[d]!); if (!isWild) put(without, c, GONE);
    for (const p of piles) {
      const t = tops.slice(); t[p] = landed(c, tops[p]!, p); const action: Choice['action'] = { type: 'play', card: c, pile: p }, mine = hand.length - 1, played = m.played + 1, fits = fitsWithout(c, t);
      // Over: every card is down, or I have no card that fits and have not played enough.
      if (left === 1) { out.push({ action, worth: worth(ended(0)), over: true }); continue; } if (fits === 0 && played < need && !set.refill) { out.push({ action, worth: worth(ended(left - 1)), over: true }); continue; }
      const went = t[p] !== tops[p], r = marks.slice(), s = others.slice(); r[p] = markRow(m.marks[next]![p]!, person, went); s[p] = far(p, went);
      describe({ mine, left: left - 1, played, fits, done: mine === 0 && !set.refill, wilds, wildDown: isWild }); net.full(fresh, without[p >> 1]!, nears[p >> 1]!, seenTop(t[p]!, p)); judge(less.map((a, k) => (k === p ? fresh : a)), action, t, out, isWild ? wildRow(wilds, wildsOut) : wildNow, r, s);
    }
    // A trade is judged before its new card is seen: the card is still to come.
    if (trading) { for (let k = 0; k < 4; k += 1) { moved[k]!.set(less[k]!); if (!isWild) net.intoPile(moved[k]!, views[k >> 1]!, top[k]!, k < 2 ? c : 101 - c); } describe({ mine: hand.length - 1, left, played: m.played, fits: fitsWithout(c, tops), coming: true, wilds }); judge(moved, { type: 'trade', card: c }, tops, swapped, isWild ? wildRow(wilds, wildsOut + 1) : wildNow); }
  }
  if (canEnd(g)) { describe({ mine: hand.length, left, played: 0, fits: fitsWithout(null, tops), done: true, wilds: myWilds }); judge(base, { type: 'end' }, tops, out); }
  if (canSkip(g) && !skipLoses(g)) { describe({ mine: hand.length, left, played: m.played, fits: fitsWithout(null, tops), skipped: true, wilds: myWilds }); judge(base, { type: 'skip' }, tops, out); }
  return [...out, ...swapped];
}

/** The robot's move at a table of three to six, from its own view. */
export function chooseAmongMany(net: Net, v: View): Decision { const c = opinions(net, v); return { action: c[best(c)]!.action, worlds: 0, cutShort: false, opinions: c }; }
