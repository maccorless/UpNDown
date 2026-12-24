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
    pub levels: [Level; 3],
    /// In those further looks, the last draw is averaged over about this many of the unseen cards, evenly spread.
    pub leaf: usize,
}
/// One more draw ahead: for the best `plays` plays within `near` of the best so far, over up to `draws` of the unseen cards (the
/// same ones for every play), the best of `replies` replies within `gap` of the best. Off when `plays` is 0.
/// A play is dropped as soon as it trails by `sure` standard errors.
#[derive(Clone, Copy, Debug)]
pub struct Level { pub plays: usize, pub near: f32, pub draws: usize, pub replies: usize, pub gap: f32, pub sure: f32,
    /// From three draws ahead: of those replies, how many are looked at further, and how near (a ratio) to the best at one draw they must be.
    pub further: usize, pub close: f32 }
pub const OFF: Level = Level { plays: 0, near: 0.0, draws: 0, replies: 0, gap: 0.0, sure: 9.0, further: 0, close: 0.0 };
impl Look {
    /// Settings by name: `quick` (one draw ahead), `middle` and `strong`.
    pub fn named(s: &str) -> Look { match s { "quick" => Look::width(4), _ => Look::width(6) } }
    pub fn width(width: usize) -> Look { Look { keep: 3, gap: 0.3, step: 20, width, near: 0.0, levels: [OFF; 3], leaf: 99 } }
}
pub struct Search<'a> { pub net: &'a Play, pub q: Arc<Quick>, pub alpha: f32, pub exact_at: usize, pub look: Look, memo: HashMap<Key, f32, Quickly>, deep: HashMap<(Key, u8), f32, Quickly>, by_draw: [f32; 100], last: Option<Node>, turn: u32,
    /// What the last `rank` saw one draw ahead and, for the plays looked at further, two or more: (play, one, further).
    pub seen: Vec<((usize, usize), f32, Option<f32>)>, pub evals: u64, pub skip: Option<(u32, u32)> }

#[inline] pub fn worth(l: &[f32; HEADS], alpha: f32) -> f32 { value(&chances(l), alpha) }

impl<'a> Search<'a> {
    pub fn new(net: &'a Play, alpha: f32, exact_at: usize) -> Self { Self::with(net, Arc::new(Quick::new(net)), alpha, exact_at) }
    /// The same with weights already packed (packing takes a moment): one `Quick` serves any number of searches.
    pub fn with(net: &'a Play, q: Arc<Quick>, alpha: f32, exact_at: usize) -> Self { Search { net, q, alpha, exact_at, look: Look::width(6), memo: Default::default(), deep: Default::default(), by_draw: [0.0; 100], last: None, turn: 0, seen: Vec::new(), evals: 0, skip: None } }
    /// The average over every next card of the best reply, by the network, for every head.
    pub fn expect_node(&mut self, n: &Node) -> [f32; HEADS] {
        let shared = self.q.clone(); let (p, q, al) = (&n.p, &*shared, self.alpha);
        // Replies from the hand, as they look before the draw.
        let mut rs: Vec<(Reply, usize, f32)> = Vec::with_capacity(24);
        for i in 0..p.nh { let c = p.hand[i]; let mut r = None;
            for k in 0..4 { if playable(p, c, k) { let r = r.get_or_insert_with(|| n.reply_base(q, i)); let v = worth(&r.logits(q, p, k, None), al); rs.push((r.clone(), k, v)); self.evals += 1; } } }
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
            for (j, (r, k, _)) in rs.iter().enumerate() {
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
        let v = if ahead == 1 { let k = (n.p.unseen / self.look.leaf).max(1); let old = self.skip; if k > 1 { self.skip = Some((k as u32, (n.p.unseen % k) as u32 + self.turn)); }
            let h = self.expect_node(n); self.skip = old; value(&h, self.alpha) } else {
            let base = match base { Some(b) => b, None => self.after_draws(n) }; let l = self.look.levels[ahead - 2]; let order = spread(&n.p, l.draws, ahead);
            let mut sum = 0f32; for &d in &order { sum += self.drawn(n, d, ahead, &l) - base.1[d as usize]; }
            base.0 + sum / order.len() as f32
        };
        self.deep.insert(key, v); v
    }
    /// The look one draw ahead, with the value card by card.
    fn after_draws(&mut self, n: &Node) -> (f32, [f32; 100]) { let h = self.expect_node(n); (value(&h, self.alpha), self.by_draw) }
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
            if ahead == 2 || near_end { best = best.max(self.after(&y, ahead - 1, None)); } else { let e = self.after_draws(&y); go.push((y, e)); }
        }
        go.sort_by(|a, b| b.1.0.total_cmp(&a.1.0)); let cut = go.first().map_or(0.0, |x| x.1.0 * l.close);
        for (y, e) in go.into_iter().take(l.further) { if e.0 < cut { break; } best = best.max(self.after(&y, ahead - 1, Some(e))); }
        best
    }

    /// Every play looked at, with its value, best first.
    pub fn rank(&mut self, p: &Pos) -> Vec<((usize, usize), f32)> {
        self.seen.clear(); self.memo.clear(); if self.deep.len() > 200_000 { self.deep.clear(); }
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
        let mut far: Vec<usize> = Vec::new();
        if p.unseen > self.exact_at + 1 { for (j, l) in k.levels.iter().enumerate() { if l.plays < 2 { break; }
            let cut = v[at[0]].1 * l.near; let mut on: Vec<usize> = at.iter().copied().take(l.plays).filter(|&i| v[i].1 >= cut).collect(); if on.len() < 2 { break; } far = on.clone();
            let order = spread(p, l.draws.min(p.unseen), j + 2); let all = p.unseen as f32;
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
        for i in 0..v.len() { self.seen.push((v[i].0, look[i].1.0, if far.contains(&i) { Some(v[i].1) } else { None })); }
        at.iter().map(|&i| v[i]).collect()
    }
}
/// The unseen cards in an order whose every beginning is spread evenly over the range; the same for all positions.
fn spread(p: &Pos, n: usize, salt: usize) -> Vec<u8> {
    let mut o = Vec::with_capacity(n);
    for i in 0..128u32 { let c = ((i.reverse_bits() >> 25) as usize + salt * 41) % 128; if (2..100).contains(&c) && p.up[c] == UNSEEN { o.push(c as u8); if o.len() == n { break; } } }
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

/// Plays one deal by search; returns the cards left (0 is a win).
pub fn play_out(s: &mut Search, mut deal: crate::rng::Deal) -> usize {
    let mut p = Pos::new(); for _ in 0..7 { p.draw(deal.next().unwrap()); }
    while p.nh > 0 {
        let v = s.rank(&p); let Some(&((i, k), _)) = v.first() else { break };
        p.play(i, k);
        if let Some(c) = deal.next() { p.draw(c); }
    }
    p.left()
}
#[inline(always)] fn playable(p: &Pos, c: u8, k: usize) -> bool { p.legal(c, k) && !(k == 1 && p.top[0] == p.top[1]) && !(k == 3 && p.top[2] == p.top[3]) }
#[inline(always)] fn farther(p: &Pos, c: u8, k: usize) -> bool { let (a, b) = (p.top[k], p.top[k ^ 1]); if k < 2 { c > b && b > a } else { c < b && b < a } }
#[inline(always)] fn jump(p: &Pos, c: u8, k: usize) -> i32 { let x = c as i32 - p.top[k] as i32; if k < 2 { x } else { -x } }
