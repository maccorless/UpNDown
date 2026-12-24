//! Looking ahead without ever knowing the next card: a play is judged by the average, over every card that could be drawn
//! (all unseen cards are equally likely), of the best reply. Near the end the same average is taken to the end of the game, exactly.
use crate::{game::*, net::*, quick::*};
use std::{collections::HashMap, sync::Arc};

/// How a look-ahead is spent.
#[derive(Clone, Copy, Debug)]
pub struct Look {
    /// Replies from the hand tried for each drawn card: at most `keep`, each within `gap` (a ratio) of the best before the draw.
    pub keep: usize, pub gap: f32,
    /// The drawn card is not tried as a forward step longer than this, unless nothing else can be played.
    pub step: i32,
    /// Plays looked at one draw ahead: at most `width`, each within `near` (a ratio) of the best by the network alone.
    pub width: usize, pub near: f32,
    /// Then level by level, two draws ahead, three draws ahead...
    pub levels: [Level; 8],
    /// In those further looks, the last draw is averaged over about this many of the unseen cards, evenly spread.
    pub leaf: usize,
    /// The same for the looks on the way there (which choose the replies worth looking at further).
    pub mid: usize,
}
/// One more draw ahead. At the root: the best `plays` plays within `near` of the best so far, over up to `draws` of the unseen cards
/// (the same ones for every play; a play is dropped as soon as it trails by `sure` standard errors); no root look when `plays` is 0.
/// Inside a still deeper look: over `inner` of the unseen cards. For each card, the best of `replies` replies within `gap` of the best;
/// from three draws ahead, only `further` of those, within `close` of the best at one draw, are looked at further.
#[derive(Clone, Copy, Debug)]
pub struct Level { pub plays: usize, pub near: f32, pub draws: usize, pub replies: usize, pub gap: f32, pub sure: f32, pub further: usize, pub close: f32, pub inner: usize }
pub const OFF: Level = Level { plays: 0, near: 0.0, draws: 0, replies: 0, gap: 0.0, sure: 9.0, further: 0, close: 0.0, inner: 0 };
impl Look {
    /// Settings by name: `quick` one draw ahead (0.02 s a game), `two` (0.1 s), `three` (0.4 s), `five` (1 s).
    pub fn named(s: &str) -> Look {
        let at = |plays, further, inner| Level { plays, near: 0.6, draws: 99, replies: 3, gap: 0.5, sure: 2.0, further, close: 0.7, inner };
        let two = |inner| Level { near: 0.5, ..at(3, 0, inner) }; let mut l = Look { leaf: 8, mid: 12, ..Look::width(6) };
        match s {
            "quick" => return Look::width(4),
            "two" => l.levels[0] = two(8),
            "three" => { l.levels[0] = two(2); l.levels[1] = at(3, 2, 2); }
            "five" => { l.levels[0] = two(1); l.levels[1] = at(3, 1, 1); l.levels[2] = at(0, 1, 1); l.levels[3] = at(3, 2, 1); }
            _ => panic!("no look called {s}"),
        }
        l
    }
    pub fn width(width: usize) -> Look { Look { keep: 3, gap: 0.3, step: 20, width, near: 0.0, levels: [OFF; 8], leaf: 99, mid: 99 } }
}
pub struct Search<'a> { pub net: &'a Play, pub q: Arc<Quick>, pub alpha: f32, pub exact_at: usize, pub look: Look, memo: HashMap<Key, f32, Quickly>, deep: HashMap<(Key, u8), f32, Quickly>, by_draw: [f32; 100], last: Option<Node>, turn: u32, pub draws: Option<(f32, [f32; 100])>, pub evals: u64, pub skip: Option<(u32, u32)> }

#[inline] pub fn worth(l: &[f32; HEADS], alpha: f32) -> f32 { value(&chances(l), alpha) }

impl<'a> Search<'a> {
    pub fn new(net: &'a Play, alpha: f32, exact_at: usize) -> Self { Self::with(net, Arc::new(Quick::new(net)), alpha, exact_at) }
    /// The same with weights already packed (packing takes a moment): one `Quick` serves any number of searches.
    pub fn with(net: &'a Play, q: Arc<Quick>, alpha: f32, exact_at: usize) -> Self { Search { net, q, alpha, exact_at, look: Look::width(6), memo: Default::default(), deep: Default::default(), by_draw: [0.0; 100], last: None, turn: 0, draws: None, evals: 0, skip: None } }
    /// The average over every next card of the best reply, by the network, for every head.
    pub fn expect_node(&mut self, n: &Node) -> [f32; HEADS] {
        let shared = self.q.clone(); let (p, q, al) = (&n.p, &*shared, self.alpha);
        // Replies from the hand, as they look before the draw.
        let mut tries: Vec<(i32, usize, usize)> = Vec::with_capacity(24); let all = self.look.keep > 24;
        for i in 0..p.nh { let c = p.hand[i]; for k in 0..4 { if playable(p, c, k) && (all || !farther(p, c, k)) { tries.push((jump(p, c, k), i, k)); } } }
        // Only short steps, and never fewer than the three shortest.
        if !all { tries.sort_unstable(); let m = tries.iter().take_while(|x| x.0 <= self.look.step).count(); tries.truncate(m.max(3)); }
        let mut made: [usize; 8] = [usize::MAX; 8]; let mut sums: Vec<Reply> = Vec::with_capacity(8);
        let mut rs: Vec<(usize, usize, f32)> = Vec::with_capacity(24);
        for &(_, i, k) in &tries { if made[i] == usize::MAX { made[i] = sums.len(); sums.push(n.reply_base(q, i)); } let v = worth(&sums[made[i]].logits(q, p, k, None), al); rs.push((made[i], k, v)); self.evals += 1; }
        rs.sort_by(|a, b| b.2.total_cmp(&a.2));
        let main = rs.iter().take(self.look.keep).take_while(|r| r.2 >= self.look.gap * rs[0].2).count();
        let mut sum = [0f32; HEADS]; let mut seen = 0; let mut tried = 0;
        for d in 2..100u8 { if p.up[d as usize] == UNSEEN {
            seen += 1; if let Some((n, off)) = self.skip { if (seen + off) % n != 0 { continue; } } tried += 1;
            let vd = [d as usize, 101 - d as usize];
            let ch = [chg(&p.up, vd[0], HAND), chg(&p.down, vd[1], HAND)];
            let dd: [Sum; 4] = std::array::from_fn(|k| q.delta(seen_top(p.top[k], k), &ch[k / 2]));
            let mut best = -1f32;
            // Stuck with this card: the game ends here, with these cards left.
            let left = p.left(); let mut bl: [f32; HEADS] = std::array::from_fn(|k| (left <= CUTS[k]) as u8 as f32);
            for (j, (r, k, _)) in rs.iter().enumerate() { let r = &sums[*r];
                let near = r.c.abs_diff(d) == 10; if j >= main && !near { continue; }
                let s = k / 2; let vc = if s == 0 { r.c as usize } else { 101 - r.c as usize };
                let l = if near {
                    // The two cards touch each other's rows: take the draw first, then the play.
                    let mut z = p.clone(); z.set(d, HAND);
                    let cg = [chg(&z.up, r.c as usize, GONE), chg(&z.down, 101 - r.c as usize, GONE)];
                    let less = std::array::from_fn(|j| { let t = seen_top(p.top[j], j); let mut a = q.apply(&n.pile[j], t, &ch[j / 2]); q.apply_in(&mut a, t, &cg[j / 2]); a });
                    let mut f = q.apply(&n.tab(q, s, vc), vc, &ch[s]); q.apply_in(&mut f, vc, &cg[s]);
                    Reply { c: r.c, less, fresh: [f; 2] }.logits(q, p, *k, None)
                } else { r.logits(q, p, *k, Some((&dd, &q.delta(vc, &ch[s])))) };
                self.evals += 1; let c = chances(&l); let v = value(&c, al); if v > best { best = v; bl = c; }
            }
            // The drawn card itself. On a nearer pile it is better than on a farther one of the same kind.
            let mut own: Option<Reply> = None;
            for k in 0..4 { if playable(p, d, k) && !(main < rs.len() && farther(p, d, k)) && !(!rs.is_empty() && jump(p, d, k) > self.look.step) {
                let r = own.get_or_insert_with(|| { let cg = [chg(&p.up, vd[0], GONE), chg(&p.down, vd[1], GONE)];
                    Reply { c: d, less: std::array::from_fn(|j| q.apply(&n.pile[j], seen_top(p.top[j], j), &cg[j / 2])), fresh: std::array::from_fn(|s| if s == k / 2 || playable(p, d, 2 * s) || playable(p, d, 2 * s + 1) { q.apply(&n.tab(q, s, vd[s]), vd[s], &cg[s]) } else { Sum([0; D]) }) } });
                self.evals += 1; let c = chances(&r.logits(q, p, k, None)); let v = value(&c, al); if v > best { best = v; bl = c; }
            } }
            self.by_draw[d as usize] = value(&bl, al); for k in 0..HEADS { sum[k] += bl[k]; }
        } }
        sum.map(|x| x / tried as f32)
    }
    /// The position's sums, from those of the turn before where they are at hand.
    pub fn node(&mut self, p: &Pos) -> Node { let n = match &self.last { Some(l) => l.toward(&self.q, p), None => Node::new(&self.q, p) }; self.last = Some(n.clone()); n }
    /// The same from a position alone.
    pub fn expect_all(&mut self, p: &Pos) -> [f32; HEADS] { let n = Node::new(&self.q, p); self.expect_node(&n) }

    /// Exact chance of winning from an afterstate, with best play and no peeking.
    pub fn exact_after(&mut self, p: &Pos) -> f32 {
        if p.left() == 0 { return 1.0; }
        if p.unseen == 0 { return self.exact_before(p); }
        let mut sum = 0.0; let mut n = 0;
        for d in 2..100u8 { if p.up[d as usize] == UNSEEN { let mut q = p.clone(); q.draw(d); sum += self.exact_before(&q); n += 1; } }
        sum / n as f32
    }
    fn exact_before(&mut self, p: &Pos) -> f32 {
        let key = key(p); if let Some(v) = self.memo.get(&key) { return *v; }
        let mut mv = Vec::with_capacity(16); p.moves(&mut mv);
        // Backward tens and small steps first: a certain win ends the look at once.
        mv.sort_by_key(|&(i, k)| { let (c, t) = (p.hand[i] as i32, p.top[k] as i32); if k < 2 { c - t } else { t - c } });
        let mut best = 0f32;
        for (i, k) in mv { let mut q = p.clone(); q.play(i, k); let v = self.exact_after(&q); if v > best { best = v; if v >= 1.0 { break; } } }
        self.memo.insert(key, best); best
    }

    /// What an afterstate is worth, looking `ahead` (two or more) draws ahead; `base` is the look one draw ahead, if it was already taken.
    fn after(&mut self, n: &Node, ahead: usize, base: Option<(f32, [f32; 100])>) -> f32 {
        if n.p.unseen <= self.exact_at { return self.exact_after(&n.p); }
        let key = (key(&n.p), ahead as u8); if let Some(v) = self.deep.get(&key) { return *v; }
        let v = if ahead == 1 { self.some_draws(n, self.look.leaf).0 } else {
            let base = match base { Some(b) => b, None => self.some_draws(n, self.look.mid) }; let l = self.look.levels[ahead - 2]; let order = spread(&n.p, l.inner, ahead, |c| !base.1[c as usize].is_nan());
            let mut sum = 0f32; for &d in &order { sum += self.drawn(n, d, ahead, &l) - base.1[d as usize]; }
            base.0 + sum / order.len() as f32
        };
        self.deep.insert(key, v); v
    }
    /// The look one draw ahead, with the value card by card.
    fn after_draws(&mut self, n: &Node) -> (f32, [f32; 100]) { self.by_draw = [f32::NAN; 100]; let h = self.expect_node(n); (value(&h, self.alpha), self.by_draw) }
    /// The same over about `most` of the cards, evenly spread; the others are marked as not a number.
    fn some_draws(&mut self, n: &Node, most: usize) -> (f32, [f32; 100]) {
        let k = (n.p.unseen / most).max(1); let old = self.skip; if k > 1 { self.skip = Some((k as u32, (n.p.unseen % k) as u32 + self.turn)); }
        let e = self.after_draws(n); self.skip = old; e
    }
    /// What an afterstate is worth once `d` has been drawn: the best reply, each looked at one draw less far.
    fn drawn(&mut self, n: &Node, d: u8, ahead: usize, l: &Level) -> f32 {
        let mut z = n.clone(); z.draw(&self.q, d); self.turn = d as u32;
        let (mut mv, mut o) = (Vec::with_capacity(24), Vec::with_capacity(24)); z.p.moves(&mut mv);
        if mv.is_empty() { let left = z.p.left(); return value(&std::array::from_fn(|k| (left <= CUTS[k]) as u8 as f32), self.alpha); }
        z.moves(&self.q, &mv, &mut o); self.evals += mv.len() as u64;
        let mut v: Vec<_> = mv.iter().zip(&o).map(|(m, l)| (*m, worth(l, self.alpha))).collect(); v.sort_by(|a, b| b.1.total_cmp(&a.1));
        let cut = v[0].1 * l.gap; let mut best = 0f32; let mut go = Vec::new(); let near_end = z.p.unseen <= self.exact_at;
        for x in v.iter().take(l.replies) { if x.1 < cut { break; }
            let mut y = z.clone(); y.play(&self.q, x.0.0, x.0.1);
            if ahead == 2 || near_end { best = best.max(self.after(&y, ahead - 1, None)); } else { let e = self.some_draws(&y, self.look.mid); go.push((y, e)); }
        }
        go.sort_by(|a, b| b.1.0.total_cmp(&a.1.0)); let cut = go.first().map_or(0.0, |x| x.1.0 * l.close);
        for (y, e) in go.into_iter().take(l.further) { if e.0 < cut { break; } best = best.max(self.after(&y, ahead - 1, Some(e))); }
        best
    }

    /// Every play looked at, with its value, best first.
    pub fn rank(&mut self, p: &Pos) -> Vec<((usize, usize), f32)> {
        self.draws = None; self.memo.clear(); if self.deep.len() > 200_000 { self.deep.clear(); }
        let mut mv = Vec::new(); p.moves(&mut mv); if mv.is_empty() { return Vec::new(); }
        let root = self.node(p); let mut o = Vec::new(); root.moves(&self.q, &mv, &mut o);
        let mut v: Vec<_> = mv.iter().zip(&o).map(|(m, l)| (*m, worth(l, self.alpha))).collect();
        let exact = p.unseen <= self.exact_at;
        // Where nothing wins (or all do), prefer the network's opinion so the game still goes as far as it can.
        if exact { for (x, l) in v.iter_mut().zip(&o) { let mut q = p.clone(); q.play(x.0.0, x.0.1); x.1 = self.exact_after(&q) + 1e-4 * worth(l, 1.0); } }
        v.sort_by(|a, b| b.1.total_cmp(&a.1));
        let k = self.look; if exact || v.len() < 2 || k.width == 0 { return v; }
        let cut = v[0].1 * k.near; v.truncate(k.width); v.retain(|x| x.1 >= cut);
        let mut look: Vec<(Node, (f32, [f32; 100]))> = Vec::new();
        for x in v.iter_mut() { let mut n = root.clone(); n.play(&self.q, x.0.0, x.0.1);
            let e = if n.p.unseen <= self.exact_at { (self.exact_after(&n.p), [0.; 100]) } else { self.after_draws(&n) }; x.1 = e.0; look.push((n, e)); }
        let mut at: Vec<usize> = (0..v.len()).collect(); at.sort_by(|&a, &b| v[b].1.total_cmp(&v[a].1));
        if p.unseen > self.exact_at + 1 { for (j, l) in k.levels.iter().enumerate() { if l.plays < 2 { continue; }
            let cut = v[at[0]].1 * l.near; let mut on: Vec<usize> = at.iter().copied().take(l.plays).filter(|&i| v[i].1 >= cut).collect(); if on.len() < 2 { break; }
            let order = spread(p, l.draws, j + 2, |_| true); let all = p.unseen as f32;
            // What looking further adds, card by card: far steadier from card to card than the values themselves.
            let mut add: Vec<Vec<f32>> = vec![Vec::new(); v.len()];
            for (n, &d) in order.iter().enumerate() {
                for &i in &on { let x = self.drawn(&look[i].0, d, j + 2, l) - look[i].1.1[d as usize]; add[i].push(x); }
                let n = n + 1; for &i in &on { v[i].1 = look[i].1.0 + add[i].iter().sum::<f32>() / n as f32; }
                if n >= 6 && n < order.len() {
                    let b = *on.iter().max_by(|&&a, &&b| v[a].1.total_cmp(&v[b].1)).unwrap();
                    on.retain(|&i| { if i == b { return true; } let m = (0..n).map(|q| add[b][q] - add[i][q]).sum::<f32>() / n as f32;
                        let s = ((0..n).map(|q| (add[b][q] - add[i][q] - m).powi(2)).sum::<f32>() / (n - 1) as f32 * (1.0 / n as f32 - 1.0 / all).max(0.0)).sqrt();
                        v[b].1 - v[i].1 <= l.sure * s + 1e-7 });
                    if on.len() == 1 { break; }
                }
            }
            // Those still in the running go first, whatever a dropped play's half-finished figure says.
            let still = on.clone(); at.sort_by(|&a, &b| still.contains(&b).cmp(&still.contains(&a)).then(v[b].1.total_cmp(&v[a].1)));
        } }
        if p.unseen > self.exact_at + 1 { self.draws = Some(look[at[0]].1); }
        at.iter().map(|&i| v[i]).collect()
    }
}
/// The first `n` of the unseen cards, in an order whose every beginning is spread evenly over the range. Where it starts depends only on
/// which cards are unseen, so plays being compared meet the same draws.
fn spread(p: &Pos, n: usize, salt: usize, of: impl Fn(u8) -> bool) -> Vec<u8> {
    let u: Vec<u8> = (2..100u8).filter(|&c| p.up[c as usize] == UNSEEN && of(c)).collect(); let n = n.min(u.len());
    let mut h = Mix(salt as u64); for &c in &u { std::hash::Hasher::write_u64(&mut h, c as u64); } let start = (h.0 >> 40) as f32 / (1u32 << 24) as f32;
    // Even steps of the golden ratio round the range.
    let mut used = 0u128; let mut o = Vec::with_capacity(n); let mut x = start;
    while o.len() < n { let mut i = (x * u.len() as f32) as usize % u.len(); while used >> i & 1 == 1 { i = (i + 1) % u.len(); } used |= 1 << i; o.push(u[i]); x = (x + 0.618_034).fract(); }
    o
}
pub type Key = (u128, u128, u32);
/// Which cards are held, which are unseen, and the tops (the order within a kind does not matter).
fn key(p: &Pos) -> Key {
    let mut t = p.top; if t[0] > t[1] { t.swap(0, 1); } if t[2] < t[3] { t.swap(2, 3); }
    let (mut h, mut u) = (0u128, 0u128); for i in 0..p.nh { h |= 1 << p.hand[i]; } for c in 2..100 { u |= ((p.up[c] == UNSEEN) as u128) << c; }
    (h, u, u32::from_le_bytes(t))
}
#[derive(Default, Clone)] pub struct Quickly;
impl std::hash::BuildHasher for Quickly { type Hasher = Mix; fn build_hasher(&self) -> Mix { Mix(0) } }
pub struct Mix(u64);
impl std::hash::Hasher for Mix {
    fn finish(&self) -> u64 { self.0 }
    fn write(&mut self, b: &[u8]) { for x in b { self.write_u64(*x as u64); } }
    fn write_u8(&mut self, x: u8) { self.write_u64(x as u64); }
    fn write_u32(&mut self, x: u32) { self.write_u64(x as u64); }
    fn write_u64(&mut self, x: u64) { let y = (self.0.rotate_left(29) ^ x) as u128 * 0x9e37_79b9_7f4a_7c15_f39c_c060_5ced_c835u128; self.0 = y as u64 ^ (y >> 64) as u64; }
    fn write_u128(&mut self, x: u128) { self.write_u64(x as u64); self.write_u64((x >> 64) as u64); }
}

/// Plays one deal by search; returns the cards left (0 is a win), and the luck of the draw: how much better the cards that came
/// were than the average card, summed over the game (by the look one draw ahead). Luck averages zero whatever the player does,
/// so wins minus luck has the same mean as wins and far less noise.
pub fn play_out(s: &mut Search, mut deal: crate::rng::Deal) -> (usize, f32) {
    let mut luck = 0f32; let mut p = Pos::new(); for _ in 0..7 { p.draw(deal.next().unwrap()); }
    while p.nh > 0 {
        let v = s.rank(&p); let Some(&((i, k), _)) = v.first() else { break };
        p.play(i, k);
        if let Some(c) = deal.next() { p.draw(c); if let Some((mean, by)) = &s.draws { luck += by[c as usize] - mean; } }
    }
    (p.left(), luck)
}
#[inline(always)] fn playable(p: &Pos, c: u8, k: usize) -> bool { p.legal(c, k) && !(k == 1 && p.top[0] == p.top[1]) && !(k == 3 && p.top[2] == p.top[3]) }
#[inline(always)] fn farther(p: &Pos, c: u8, k: usize) -> bool { let (a, b) = (p.top[k], p.top[k ^ 1]); if k < 2 { c > b && b > a } else { c < b && b < a } }
#[inline(always)] fn jump(p: &Pos, c: u8, k: usize) -> i32 { let x = c as i32 - p.top[k] as i32; if k < 2 { x } else { -x } }
