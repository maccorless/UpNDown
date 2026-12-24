//! Layered search with the draw order known.
//!
//! Layer n holds positions after n plays. A position is (R, a1<=a2, d1<=d2): R is the set of cards not yet played, a1/a2
//! the tops of the ascending piles, d1/d2 of the descending ones. The hand is R without the cards still undrawn, and
//! after n plays the first min(n + hand, N) cards of the deck have been drawn whatever was played, so (n, R) fixes it.
//!
//! Each layer is expanded into the next. If a layer has more than `width` positions only the best by a heuristic are kept
//! and the search is marked truncated. Reaching layer N is a win. An empty layer proves the deal unwinnable ONLY when
//! nothing was ever truncated; otherwise the answer is "not found". See README.md for why each rule below is sound:
//!   1. dead card, 2. dominance, 3. free play, 4. no passing over a loose card.

#[derive(Clone, Copy)]
#[repr(C)]
struct Node {
    rem: u128,
    score: i32,
    parent: u32,
    next: u32,
    tops: [u8; 4], // a1 <= a2, d1 <= d2
    card: u8,
    onto: u8, // the value of the top the card was put on
    asc: bool,
}

#[derive(Clone, Copy)]
struct Step {
    parent: u32,
    card: u8,
    onto: u8,
    asc: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Play {
    pub card: u8,
    pub pile: u8, // 0,1 ascending; 2,3 descending, as the engine's pile ids
}

pub enum Outcome {
    Won(Vec<Play>),
    /// Complete search, no win exists.
    Unwinnable,
    /// The width was not enough to decide.
    Truncated,
}

const NIL: u32 = u32::MAX;

#[inline(always)]
fn above(v: u8) -> u128 {
    (!0u128 << v) << 1
}
#[inline(always)]
fn below(v: u8) -> u128 {
    (1u128 << v) - 1
}
#[inline(always)]
fn bit(v: u8) -> u128 {
    1u128 << v
}
/// What can go on an ascending / descending pile with this top. Tops are at most 100, so nothing overflows.
#[inline(always)]
fn up(top: u8) -> u128 {
    above(top) | (bit(top) >> 10)
}
#[inline(always)]
fn down(top: u8) -> u128 {
    below(top) | (bit(top) << 10)
}

/// Rule 1. False when some remaining card can never be played again, whatever happens.
#[inline(always)]
fn alive(rem: u128, t: [u8; 4]) -> bool {
    if rem & !(above(t[0]) | below(t[3])) == 0 {
        return true;
    }
    // All the tops the ascending piles could ever show, counting no card as used up; then the same for the descending.
    let mut s = rem & above(t[0]);
    let tops = bit(t[0]) | bit(t[1]);
    loop {
        let new = ((s | tops) >> 10) & rem & !s;
        if new == 0 {
            break;
        }
        s |= new | (rem & above(new.trailing_zeros() as u8));
    }
    let mut z = rem & below(t[3]);
    let tops = bit(t[2]) | bit(t[3]);
    loop {
        let new = ((z | tops) << 10) & rem & !z;
        if new == 0 {
            break;
        }
        z |= new | (rem & below(127 - new.leading_zeros() as u8));
    }
    rem & !(s | z) == 0
}

/// Rule 2. With the same cards remaining, does x do at least as well as y? True when, for some pairing of the piles, every
/// remaining card that can go on y's pile can go on x's.
#[inline(always)]
fn dominates(rem: u128, x: [u8; 4], y: [u8; 4]) -> bool {
    let sub = |p: u128, q: u128| rem & p & !q == 0;
    let (x0, x1, y0, y1) = (up(x[0]), up(x[1]), up(y[0]), up(y[1]));
    if !((sub(y0, x0) && sub(y1, x1)) || (sub(y0, x1) && sub(y1, x0))) {
        return false;
    }
    let (x0, x1, y0, y1) = (down(x[2]), down(x[3]), down(y[2]), down(y[3]));
    (sub(y0, x0) && sub(y1, x1)) || (sub(y0, x1) && sub(y1, x0))
}

/// Rules 3 and 4 are about loose cards: cards in hand with neither card ten away still to come, and no top showing, on a
/// pile of the kind that could take it, that would make this card a jump of ten.
#[inline(always)]
fn loose(hand: u128, rem: u128, t: [u8; 4]) -> u128 {
    let jumps = ((bit(t[0]) | bit(t[1])) >> 10) | ((bit(t[2]) | bit(t[3])) << 10);
    hand & !(rem << 10) & !(rem >> 10) & !jumps
}

/// Rule 3. A play that costs nothing: if the position can be won, it can be won starting with this play. Either a jump of
/// ten by a card whose own next jump is gone, or a loose card that goes past nothing the pile could have taken.
#[inline(always)]
fn free_move(hand: u128, rem: u128, t: [u8; 4], loose: u128) -> Option<(u8, usize)> {
    let mut c = hand & !(rem << 10) & !(rem >> 10);
    while c != 0 {
        let v = c.trailing_zeros() as u8;
        c &= c - 1;
        let rest = rem & !bit(v);
        for p in 0..4 {
            let (before, after) = if p < 2 { (up(t[p]), up(v)) } else { (down(t[p]), down(v)) };
            if before & bit(v) == 0 || rest & before & !after != 0 {
                continue;
            }
            if loose & bit(v) != 0 || !(0..4).any(|q| q != p && if q < 2 { t[q] == v + 10 } else { t[q] + 10 == v }) {
                return Some((v, p));
            }
        }
    }
    None
}

/// Rule 4. Without the plays that pass over a loose card: if putting c on a pile wins and a loose card b lies between the
/// top and c, putting b there first wins too. Jumps of ten pass over nothing.
#[inline(always)]
fn no_passing(m: u128, top: u8, ascending: bool, loose: u128) -> u128 {
    if ascending {
        let b = loose & above(top);
        if b == 0 { m } else { m & !above(b.trailing_zeros() as u8) }
    } else {
        let b = loose & below(top);
        if b == 0 { m } else { m & !below(127 - b.leading_zeros() as u8) }
    }
}

pub struct Weights {
    pub room: i32,
    pub stuck: i32,
    pub pairs: i32,
    pub gap: i32,
    pub cash: i32,
    pub cashhand: i32,
    pub least: i32,
    pub hroom: i32,
    pub soon: i32,
    pub jumpsoon: i32,
}
impl Default for Weights {
    fn default() -> Self {
        Weights { room: 100, stuck: 580, pairs: 84, gap: 61, cash: 700, cashhand: 400, least: -90, hroom: -26, soon: 47, jumpsoon: 195 }
    }
}

pub struct Solver {
    pub weights: Weights,
    pub nodes: u64,
    pub peak: usize,
    /// The next 12 cards to be drawn.
    near: u128,
    heads: Vec<u32>,
    cur: Vec<Node>,
    nxt: Vec<Node>,
    order: Vec<(i32, u32)>,
    history: Vec<Vec<Step>>,
}

impl Solver {
    pub fn new() -> Self {
        Solver { weights: Weights::default(), nodes: 0, peak: 0, near: 0, heads: Vec::new(), cur: Vec::new(), nxt: Vec::new(), order: Vec::new(), history: Vec::new() }
    }

    /// Lower is better. Weights found by hill climbing on seeds from 3,100,000,000 up (never on the published deals). It
    /// decides only which positions a cut layer keeps, so it cannot make an answer wrong.
    #[inline(always)]
    fn score(&self, rem: u128, t: [u8; 4], undrawn: u128) -> i32 {
        let w = &self.weights;
        let (a, b, c, d) = (rem & above(t[0]), rem & above(t[1]), rem & below(t[2]), rem & below(t[3]));
        let n = |m: u128| m.count_ones() as i32;
        // How many piles each card can go on the ordinary way, summed over a set of cards.
        let room = |m: u128| n(a & m) + n(b & m) + n(c & m) + n(d & m);
        let held = rem & !undrawn;
        let near = held | self.near;
        let jumps = ((bit(t[0]) | bit(t[1])) >> 10) | ((bit(t[2]) | bit(t[3])) << 10);
        let gap = t[0] as i32 + t[1] as i32 - t[2] as i32 - t[3] as i32;
        w.stuck * n(rem & !(a | d)) + w.gap * gap + w.least * (n(a | d) - n(b | c))
            - w.room * room(rem)
            - w.hroom * room(held)
            - w.soon * room(near)
            - w.pairs * n(rem & (rem >> 10))
            - w.jumpsoon * n(near & (near >> 10))
            - w.cash * n(rem & jumps)
            - w.cashhand * n(held & jumps)
    }

    /// One pass at a fixed width. `cap` bounds the positions made for one layer before the cut (memory).
    pub fn solve(&mut self, deck: &[u8], hand: usize, max_card: u8, width: usize, cap: usize) -> Outcome {
        let n = deck.len();
        let all: u128 = deck.iter().fold(0, |m, &c| m | bit(c));
        let mut undrawn = all;
        for &c in &deck[..hand.min(n)] {
            undrawn &= !bit(c);
        }
        let start = [LOW_BASE, LOW_BASE, max_card + 1, max_card + 1];
        let mut cur = std::mem::take(&mut self.cur);
        let mut nxt = std::mem::take(&mut self.nxt);
        cur.clear();
        cur.push(Node { rem: all, score: 0, parent: NIL, next: NIL, tops: start, card: 0, onto: 0, asc: false });
        let mut truncated = false;
        let mut outcome = None;
        while self.history.len() < n {
            self.history.push(Vec::new());
        }
        for layer in 0..n {
            self.near = deck[(layer + hand).min(n)..(layer + hand + 12).min(n)].iter().fold(0, |m, &c| m | bit(c));
            nxt.clear();
            let size = (cur.len() * 8).next_power_of_two().clamp(256, 1 << 24);
            self.heads.clear();
            self.heads.resize(size, NIL);
            'expand: for (i, node) in cur.iter().enumerate() {
                let in_hand = node.rem & !undrawn;
                let loose = loose(in_hand, node.rem, node.tops);
                if let Some((card, pile)) = free_move(in_hand, node.rem, node.tops, loose) {
                    self.add(&mut nxt, node, i as u32, card, pile, undrawn);
                    continue;
                }
                let t = node.tops;
                for p in 0..4 {
                    if (p == 1 && t[1] == t[0]) || (p == 3 && t[3] == t[2]) {
                        continue;
                    }
                    let mut m = in_hand & if p < 2 { up(t[p]) } else { down(t[p]) };
                    m = no_passing(m, t[p], p < 2, loose);
                    while m != 0 {
                        let card = m.trailing_zeros() as u8;
                        m &= m - 1;
                        self.add(&mut nxt, node, i as u32, card, p, undrawn);
                    }
                }
                if nxt.len() >= cap {
                    truncated = true;
                    break 'expand;
                }
            }
            if nxt.is_empty() {
                outcome = Some(if truncated { Outcome::Truncated } else { Outcome::Unwinnable });
                break;
            }
            self.peak = self.peak.max(nxt.len());
            // Replaced positions were overwritten in place or marked dead (card 0).
            self.order.clear();
            self.order.extend(nxt.iter().enumerate().filter(|(_, x)| x.card != 0).map(|(i, x)| (x.score, i as u32)));
            if self.order.len() > width {
                truncated = true;
                self.order.select_nth_unstable(width);
                self.order.truncate(width);
            }
            if truncated || self.order.len() > cap / 64 {
                // So that if `cap` cuts the next layer short, the best have been expanded.
                self.order.sort_unstable();
            }
            cur.clear();
            let hist = &mut self.history[layer];
            hist.clear();
            for &(_, i) in &self.order {
                let x = nxt[i as usize];
                hist.push(Step { parent: x.parent, card: x.card, onto: x.onto, asc: x.asc });
                cur.push(x);
            }
            if layer + hand < n {
                undrawn &= !bit(deck[layer + hand]);
            }
        }
        self.cur = cur;
        self.nxt = nxt;
        outcome.unwrap_or_else(|| Outcome::Won(self.line(n, max_card)))
    }

    #[inline(always)]
    fn add(&mut self, nxt: &mut Vec<Node>, from: &Node, parent: u32, card: u8, pile: usize, undrawn: u128) {
        self.nodes += 1;
        let rem = from.rem & !bit(card);
        let mut t = from.tops;
        let onto = t[pile];
        t[pile] = card;
        let k = pile & 2;
        if t[k] > t[k + 1] {
            t.swap(k, k + 1);
        }
        if !alive(rem, t) {
            return;
        }
        // The top bits of the products: the others do not depend on every card.
        let h = (rem as u64).wrapping_mul(0x9e3779b97f4a7c15) ^ ((rem >> 64) as u64).wrapping_mul(0xd6e8feb86659fd93).rotate_left(32);
        let h = (h ^ (h >> 32)).wrapping_mul(0xd6e8feb86659fd93);
        let slot = (h >> (64 - self.heads.len().trailing_zeros())) as usize;
        let head = self.heads[slot];
        let mut node = Node { rem, score: 0, parent, next: head, tops: t, card, onto, asc: pile < 2 };
        let mut placed = false;
        let mut i = head;
        while i != NIL {
            let old = nxt[i as usize];
            if old.rem == rem && old.card != 0 {
                if !placed && dominates(rem, old.tops, t) {
                    return;
                }
                if dominates(rem, t, old.tops) {
                    if placed {
                        nxt[i as usize].card = 0;
                    } else {
                        node.score = self.score(rem, t, undrawn);
                        node.next = old.next;
                        nxt[i as usize] = node;
                        placed = true;
                    }
                }
            }
            i = old.next;
        }
        if !placed {
            node.score = self.score(rem, t, undrawn);
            self.heads[slot] = nxt.len() as u32;
            nxt.push(node);
        }
    }

    /// Walks back from the last layer, then forward giving each play its real pile id.
    fn line(&self, n: usize, max_card: u8) -> Vec<Play> {
        let mut steps = Vec::with_capacity(n);
        let mut at = 0u32;
        for layer in (0..n).rev() {
            let s = self.history[layer][at as usize];
            steps.push(s);
            at = s.parent;
        }
        steps.reverse();
        let mut tops = [LOW_BASE, LOW_BASE, max_card + 1, max_card + 1];
        steps
            .iter()
            .map(|s| {
                let base = if s.asc { 0 } else { 2 };
                let pile = if tops[base] == s.onto { base } else { base + 1 };
                assert_eq!(tops[pile], s.onto);
                tops[pile] = s.card;
                Play { card: s.card, pile: pile as u8 }
            })
            .collect()
    }
}

const LOW_BASE: u8 = 1;

/// Exhaustive search with none of the rules above, only remembering positions seen: the check on them. Small decks only.
pub fn brute_force(deck: &[u8], hand: usize, max_card: u8) -> bool {
    use std::collections::HashSet;
    fn go(deck: &[u8], hand: usize, n: usize, rem: u128, t: [u8; 4], seen: &mut HashSet<(u128, [u8; 4])>) -> bool {
        if rem == 0 {
            return true;
        }
        let mut key = t;
        key[..2].sort_unstable();
        key[2..].sort_unstable();
        if !seen.insert((rem, key)) {
            return false;
        }
        for &c in &deck[..(n + hand).min(deck.len())] {
            if rem & (1 << c) == 0 {
                continue;
            }
            for p in 0..4 {
                let ok = if p < 2 { c > t[p] || c + 10 == t[p] } else { c < t[p] || c == t[p] + 10 };
                if ok {
                    let mut u = t;
                    u[p] = c;
                    if go(deck, hand, n + 1, rem & !(1 << c), u, seen) {
                        return true;
                    }
                }
            }
        }
        false
    }
    let all = deck.iter().fold(0u128, |m, &c| m | (1 << c));
    go(deck, hand, 0, all, [1, 1, max_card + 1, max_card + 1], &mut HashSet::new())
}
