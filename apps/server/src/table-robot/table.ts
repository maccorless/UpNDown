// The rules and what one seat knows (tools/tables/core/seat/src: rules.rs, view.rs, game.rs). The rules and views are for any number of seats; a Game (a guessed table) is for two.
//
// HARD RULE: a View holds only what a person in that seat could know: what the whole table saw, and the seat's own cards. Never fill it with another
// hand, with the cards or order of the draw pile, or with which card another player traded away.
// A Game here is always a guess: the robot makes it from a View with cards it has dealt by chance.

export type Limit = 'off' | 'once' | 'unlimited';
export interface Settings { lo: number; hi: number; hand: number; minCards: number; refill: boolean; skip: Limit; trade: Limit; silent: boolean; /** Wild cards in the deck, 0 to 4. */ wilds: number }
/** A wild card, in a hand, in the pile and as the card of a play. They all look alike. */
export const WILD = 0;
export const NORMAL: Settings = { lo: 2, hi: 99, hand: 7, minCards: 2, refill: false, skip: 'off', trade: 'off', silent: false, wilds: 0 };
export type Action = { type: 'play'; card: number; pile: number } | { type: 'end' } | { type: 'skip' } | { type: 'trade'; card: number };
export type Phase = 'playing' | 'won' | 'lost';
/** What everybody saw happen, and the table just after it. Piles 0 and 1 climb, 2 and 3 fall. Marks: 0 none, 1 like, 2 love, 3 really love. */
export interface Moment { seat: number; deed: 'deal' | 'play' | 'end' | 'skip' | 'trade'; card: number; pile: number; tops: number[]; turn: number; played: number; drawLeft: number; sizes: number[]; marks: number[][]; phase: Phase }
/** The seat's own cards changing at moment `at`: these came in, and this one went back to the draw pile in a trade. */
export interface Mine { at: number; drew: number[]; /** A wild card is 0, so compare with null. */ gave: number | null }
export interface Public { settings: Settings; people: boolean[]; past: Moment[]; skips: number[]; trades: number[]; skipsInARow: number }
export interface View { me: number; hand: number[]; public: Public; mine: Mine[] }

export const allows = (limit: Limit, used: number): boolean => limit === 'unlimited' || (limit === 'once' && used < 1);
export const now = (g: Public): Moment => g.past[g.past.length - 1]!;
export const required = (s: Settings, drawLeft: number): number => (drawLeft === 0 ? 1 : s.minCards);
export const cardsLeft = (g: Public): number => { const m = now(g); let n = m.drawLeft; for (const s of m.sizes) n += s; return n; };
export const canEnd = (g: Public): boolean => { const m = now(g); return m.played >= required(g.settings, m.drawLeft); };
export const canSkip = (g: Public): boolean => { const m = now(g); return m.played === 0 && allows(g.settings.skip, g.skips[m.turn]!); };
/** At most one trade a turn, even where trades are unlimited. */
export const canTrade = (g: Public): boolean => { const m = now(g); return m.drawLeft > 0 && tradesThisTurn(g) === 0 && allows(g.settings.trade, g.trades[m.turn]!); };
/** Whether a skip now would be the one that completes the round and loses the game. */
export const skipLoses = (g: Public): boolean => g.skipsInARow >= now(g).sizes.length - 1;
export const legal = (card: number, top: number, pile: number): boolean => (card === WILD ? true : pile < 2 ? card > top || card + 10 === top : card < top || card === top + 10);
/** What the pile shows after a card is played on it: a wild card lands ten back, but never past 1 or 100. */
export const landed = (card: number, top: number, pile: number): number => (card !== WILD ? card : pile < 2 ? Math.max(1, top - 10) : Math.min(100, top + 10));
/** Wild cards not yet played, wherever they are. Everyone can count this. */
export function wildsLeft(g: Public): number { let n = g.settings.wilds; if (n > 0) for (const m of g.past) if (m.deed === 'play' && m.card === WILD) n -= 1; return n; }
/** Trades made so far by the seat on turn, this turn. */
export function tradesThisTurn(g: Public): number {
  const turn = now(g).turn; let n = 0;
  for (let i = g.past.length - 1; i >= 0; i -= 1) { const m = g.past[i]!; if (m.seat !== turn || m.turn !== turn || m.deed === 'deal' || m.deed === 'end' || m.deed === 'skip') break; if (m.deed === 'trade') n += 1; }
  return n;
}
/** How many cards the seat that acted at moment t drew then: anyone can tell from the hand sizes. */
export function took(g: Public, t: number): number { if (t === 0) return 0; const a = g.past[t - 1]!, b = g.past[t]!; return b.sizes[b.seat]! + (b.deed === 'play' || b.deed === 'trade' ? 1 : 0) - a.sizes[b.seat]!; }

/** The mark one card alone would earn each pile (a wild card earns none), looked up by (falls ? 1 : 0, top, card). */
export class Reach {
  private static made = new Map<number, Reach>();
  private readonly table = new Uint8Array(2 * 128 * 128);
  static of(s: Settings): Reach { const size = s.hi - s.lo + 1; let r = Reach.made.get(size); if (!r) { r = new Reach(size); Reach.made.set(size, r); } return r; }
  private constructor(size: number) {
    const most = (share: number): number => { let n = 0; while (n + 1 <= size && (n + 1) / size <= share) n += 1; return n; };
    const love = most(0.03), like = most(0.105);
    for (let kind = 0; kind < 2; kind += 1) for (let top = 0; top < 128; top += 1) for (let card = 0; card < 128; card += 1) {
      const pile = kind * 2; const step = Math.abs(card - top);
      this.table[(kind << 14) | (top << 7) | card] = card === WILD || card > 100 || !legal(card, top, pile) ? 0 : (kind === 0 ? card + 10 === top : card === top + 10) ? 3 : step <= love ? 2 : step <= like ? 1 : 0;
    }
  }
  grade(card: number, top: number, pile: number): number { return this.table[((pile >> 1) << 14) | (top << 7) | card]!; }
  marks(hand: readonly number[], tops: readonly number[]): number[] {
    const out = [0, 0, 0, 0];
    for (let p = 0; p < 4; p += 1) for (let i = 0; i < hand.length; i += 1) { const q = this.grade(hand[i]!, tops[p]!, p); if (q > out[p]!) out[p] = q; }
    return out;
  }
}

/** How a seat marks in a guessed table: at once, so many deeds late, only some levels (bit 0 like, 1 love, 2 really love), or never. */
export type Marker = { kind: 'exact' } | { kind: 'late'; by: number } | { kind: 'some'; ticked: number } | { kind: 'never' };
export interface World { hands: number[][]; pile: number[] }

export class Game {
  readonly reach: Reach;
  hands: number[][];
  /** The draw pile, next card last. */
  pile: number[];
  markers: Marker[];
  /** What each seat's marks would be if exact, from moment `exactFrom` on. */
  private exact: number[][][];
  private exactFrom: number;
  public: Public;
  mine: Mine[][];
  /** This seat draws from the bottom, so that the partner gets the same cards after each of the moves that are compared. */
  private fromBelow: number;

  private constructor(from: Game | null, view?: View, world?: World, markers?: Marker[]) {
    if (from) {
      const g = from.public;
      this.reach = from.reach; this.hands = from.hands.map((h) => h.slice()); this.pile = from.pile.slice(); this.markers = from.markers; this.exact = from.exact.slice(); this.exactFrom = from.exactFrom;
      this.public = { settings: g.settings, people: g.people, past: g.past.slice(), skips: g.skips.slice(), trades: g.trades.slice(), skipsInARow: g.skipsInARow }; this.mine = from.mine.map((m) => m.slice()); this.fromBelow = from.fromBelow;
      return;
    }
    const v = view!, g = v.public, other = 1 - v.me, last = g.past.length - 1;
    this.reach = Reach.of(g.settings); this.hands = world!.hands; this.pile = world!.pile.slice().reverse(); this.markers = markers!; this.public = g; this.mine = v.me === 0 ? [v.mine, []] : [[], v.mine]; this.fromBelow = other;
    // What a late marker will still show: the exact marks of the last few moments, as far back as this hand was the one they held.
    this.exactFrom = Math.max(0, last - 3); this.exact = []; for (let t = this.exactFrom; t <= last; t += 1) this.exact.push(g.past[t]!.marks.slice());
    for (let t = last; t >= this.exactFrom; t -= 1) { const m = g.past[t]!; this.exact[t - this.exactFrom]![other] = m.turn === other ? [0, 0, 0, 0] : this.reach.marks(this.hands[other]!, m.tops); if (m.seat === other) break; }
  }
  /** A guessed world as a game that goes on from the view. */
  static guess(view: View, world: World, markers: Marker[]): Game { return new Game(null, view, world, markers); }
  copy(): Game { return new Game(this); }
  get now(): Moment { return now(this.public); }
  view(seat: number): View { return { me: seat, hand: this.hands[seat]!.slice().sort((a, b) => a - b), public: this.public, mine: this.mine[seat]! }; }
  /** Makes this card the next one, by changing places with the one on top. */
  nextCard(card: number): void { const i = this.pile.indexOf(card), top = this.pile.length - 1; this.pile[i] = this.pile[top]!; this.pile[top] = card; }

  private draw(seat: number, most: number): number[] {
    const out: number[] = [];
    while (out.length < most && this.pile.length > 0) { const c = seat === this.fromBelow ? this.pile.shift()! : this.pile.pop()!; this.hands[seat]!.push(c); out.push(c); }
    return out;
  }
  /** Does what the seat on turn chose; `backAt` is where a traded card goes back, counted from the top. Only for actions that are allowed. */
  act(a: Action, backAt: number): void {
    const g = this.public, m = this.now, s = m.turn, set = g.settings, at = g.past.length, hand = this.hands[s]!;
    const fill = (): void => { const drew = this.draw(s, Math.max(0, set.hand - hand.length)); if (drew.length) this.mine[s]!.push({ at, drew, gave: null }); };
    const next = (): number => (this.hands[1 - s]!.length > 0 ? 1 - s : s);
    if (a.type === 'play') {
      hand.splice(hand.indexOf(a.card), 1); const tops = m.tops.slice(); tops[a.pile] = landed(a.card, m.tops[a.pile]!, a.pile);
      if (set.refill) fill();
      g.skipsInARow = 0;
      const won = this.hands[0]!.length === 0 && this.hands[1]!.length === 0;
      // The server ends the turn by itself when the last card is played, and the table sees both at once.
      if (hand.length === 0 && m.played + 1 >= required(set, this.pile.length) && !won) { fill(); this.close(s, 'play', a.card, a.pile, tops, next(), 0, false); } else this.close(s, 'play', a.card, a.pile, tops, s, m.played + 1, false);
    } else if (a.type === 'end') {
      if (!set.refill) fill();
      this.close(s, 'end', 0, 0, m.tops, next(), 0, false);
    } else if (a.type === 'skip') {
      g.skips[s]! += 1; g.skipsInARow += 1; const full = g.skipsInARow >= 2; this.close(s, 'skip', 0, 0, m.tops, full ? s : next(), 0, full);
    } else {
      hand.splice(hand.indexOf(a.card), 1); const drew = this.draw(s, 1); this.pile.splice(this.pile.length - backAt, 0, a.card);
      this.mine[s]!.push({ at, drew, gave: a.card }); g.trades[s]! += 1; this.close(s, 'trade', 0, 0, m.tops, s, m.played, false);
    }
  }
  private close(seat: number, deed: Moment['deed'], card: number, pile: number, tops: number[], turn: number, played: number, lost: boolean): void {
    const g = this.public, set = g.settings, drawLeft = this.pile.length; let phase: Phase = 'playing';
    if (lost) phase = 'lost';
    else if (this.hands[0]!.length === 0 && this.hands[1]!.length === 0) phase = 'won';
    else if (played < required(set, drawLeft)) { const h = this.hands[turn]!; let stuck = true; for (let i = 0; stuck && i < h.length; i += 1) for (let p = 0; p < 4; p += 1) if (legal(h[i]!, tops[p]!, p)) { stuck = false; break; } if (stuck) phase = 'lost'; }
    const none = [0, 0, 0, 0]; const exact = [0, 1].map((s) => (phase === 'playing' && s !== turn ? this.reach.marks(this.hands[s]!, tops) : none)); this.exact.push(exact); const k = this.exact.length - 1;
    const before = g.past.length ? now(g).marks : [none, none];
    const marks = [0, 1].map((s) => {
      if (set.silent || phase !== 'playing') return none;
      const how = this.markers[s]!;
      if (how.kind === 'exact') return exact[s]!;
      if (how.kind === 'never') return none;
      if (how.kind === 'late') return this.exact[Math.max(0, k - how.by)]![s]!;
      const m = (s === turn ? before[s]! : exact[s]!).slice();
      if (s === turn && deed === 'play' && s === seat) m[pile] = this.reach.marks(this.hands[s]!, tops)[pile]!;
      return m.map((l) => (l > 0 && (how.ticked >> (l - 1)) & 1 ? l : 0));
    });
    g.past.push({ seat, deed, card, pile, tops, turn, played, drawLeft, sizes: [this.hands[0]!.length, this.hands[1]!.length], marks, phase });
  }
}
