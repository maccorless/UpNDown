//! Looking ahead without ever knowing the next card: a play is judged by the average, over every card that could be drawn
//! (all unseen cards are equally likely), of the best reply. Near the end the same average is taken to the end of the game, exactly.
use crate::{game::*, net::*};
use std::collections::HashMap;

pub struct Search<'a> { pub net: &'a Play, pub alpha: f32, pub exact_at: usize, memo: HashMap<(u128, u32), f32>, pub evals: u64, pub skip: Option<(u32, u32)> }

#[inline] pub fn worth(l: &[f32; HEADS], alpha: f32) -> f32 {
    let p = sigmoid(l[0]);
    if alpha == 0.0 { p } else { p + alpha * l[1..].iter().map(|x| sigmoid(*x)).sum::<f32>() / (HEADS - 1) as f32 }
}

impl<'a> Search<'a> {
    pub fn new(net: &'a Play, alpha: f32, exact_at: usize) -> Self { Search { net, alpha, exact_at, memo: HashMap::new(), evals: 0, skip: None } }

    /// Exact chance of winning from an afterstate, with best play and no peeking.
    fn exact_after(&mut self, p: &Pos) -> f32 {
        if p.left() == 0 { return 1.0; }
        if p.unseen == 0 { return self.exact_before(p); }
        let mut sum = 0.0; let mut n = 0;
        for d in 2..100u8 { if p.up[d as usize] == UNSEEN { let mut q = p.clone(); q.draw(d); sum += self.exact_before(&q); n += 1; } }
        sum / n as f32
    }
    fn exact_before(&mut self, p: &Pos) -> f32 {
        let mut t = p.top; if t[0] > t[1] { t.swap(0, 1); } if t[2] < t[3] { t.swap(2, 3); }
        let mut m = 0u128; for i in 0..p.nh { m |= 1 << p.hand[i]; }
        // Which cards are unseen is needed too. A card is in hand, unseen or gone: hand and unseen use two masks folded into one key.
        let mut u = 0u128; for c in 2..100 { if p.up[c] == UNSEEN { u |= 1 << c; } }
        let key = (m ^ u.rotate_left(61).wrapping_mul(0x9e37_79b9_7f4a_7c15_f39c_c060_5ced_c835), u32::from_le_bytes(t));
        if let Some(v) = self.memo.get(&key) { return *v; }
        let mut mv = Vec::with_capacity(16); p.moves(&mut mv);
        // Backward tens and small steps first: a certain win ends the look at once.
        mv.sort_by_key(|&(i, k)| { let (c, t) = (p.hand[i] as i32, p.top[k] as i32); if k < 2 { c - t } else { t - c } });
        let mut best = 0f32;
        for (i, k) in mv { let mut q = p.clone(); q.play(i, k); let v = self.exact_after(&q); if v > best { best = v; if v >= 1.0 { break; } } }
        self.memo.insert(key, best); best
    }

    /// The average over every next card of the best reply, by the network.
    pub fn expect(&mut self, p: &Pos) -> f32 {
        if p.unseen <= self.exact_at { return self.exact_after(p); }
        let v = self.expect_all(p); if self.alpha == 0.0 { v[0] } else { v[0] + self.alpha * v[1..].iter().sum::<f32>() / (HEADS - 1) as f32 }
    }
    /// The same average for every head, following the best reply by `worth`.
    pub fn expect_all(&mut self, p: &Pos) -> [f32; HEADS] {
        let net = self.net; let base = net.accs(p);
        let mut pre = [[[0f32; D]; 2]; 8];
        for i in 0..p.nh { let c = p.hand[i] as usize; for d in 0..2 {
            // Worth making only if some pile of that kind could take the card.
            if (0..2).any(|k| p.legal(c as u8, d * 2 + k)) { pre[i][d] = net.full(p.view(d == 1), if d == 1 { 101 - c } else { c }); }
        } }
        let mut sum = [0f32; HEADS]; let mut seen = 0; let mut tried = 0;
        for d in 2..100u8 { if p.up[d as usize] == UNSEEN {
            // Training may look at every n-th unseen card only, from a random start: a fair sample, several times quicker.
            seen += 1; if let Some((n, off)) = self.skip { if (seen + off) % n != 0 { continue; } } tried += 1;
            let mut q = p.clone(); q.draw(d);
            let vd = [d as usize, 101 - d as usize];
            let mut b2 = base;
            for k in 0..4 { let s = (k >= 2) as usize; net.change(&mut b2[k], p.view(s == 1), seen_top(p.top[k], k), vd[s], HAND); }
            let mut best = -1f32; let mut bl = [f32::NEG_INFINITY; HEADS];
            // Stuck with this card: the game ends here, with these cards left.
            let left = q.left(); for k in 0..HEADS { if left <= CUTS[k] { bl[k] = f32::INFINITY; } }
            for i in 0..q.nh {
                let c = q.hand[i]; let vc = [c as usize, 101 - c as usize];
                let ok: [bool; 4] = std::array::from_fn(|k| q.legal(c, k) && !(k == 1 && q.top[0] == q.top[1]) && !(k == 3 && q.top[2] == q.top[3]));
                if !ok.iter().any(|x| *x) { continue; }
                let mut less = b2; let mut lp: [[Option<Part>; 2]; 4] = Default::default();
                for k in 0..4 { let s = (k >= 2) as usize; net.change(&mut less[k], q.view(s == 1), seen_top(q.top[k], k), vc[s], GONE); }
                for s in 0..2 {
                    if !ok[s * 2] && !ok[s * 2 + 1] { continue; }
                    let mut f = if i < p.nh { let mut f = pre[i][s]; net.change(&mut f, p.view(s == 1), vc[s], vd[s], HAND); f } else { net.full(q.view(s == 1), vc[s]) };
                    net.change(&mut f, q.view(s == 1), vc[s], vc[s], GONE);
                    let mut fp: [Option<Part>; 2] = Default::default();
                    for k in s * 2..s * 2 + 2 { if ok[k] {
                        let mut top = q.top; top[k] = c; let o = order(&top);
                        self.evals += 1;
                        let l = net.dense[stage(p.left() - 1)].finish(net.gather(stage(p.left() - 1), &o, k, &less, &f, &mut lp, &mut fp));
                        let v = worth(&l, self.alpha); if v > best { best = v; bl = l; }
                    } }
                }
            }
            for k in 0..HEADS { sum[k] += sigmoid(bl[k]); }
        } }
        sum.map(|x| x / tried as f32)
    }

    /// Every play with its value, best first. `width` plays are looked at with one draw ahead; `deep` of those with two draws
    /// ahead, keeping the best `reply` replies to each card.
    pub fn rank(&mut self, p: &Pos, width: usize, deep: usize, reply: usize) -> Vec<((usize, usize), f32)> {
        self.memo.clear();
        let mut mv = Vec::new(); p.moves(&mut mv);
        if p.unseen <= self.exact_at + 1 || mv.len() < 2 {
            let mut v: Vec<_> = if p.unseen <= self.exact_at { mv.iter().map(|&(i, k)| { let mut q = p.clone(); q.play(i, k); ((i, k), self.exact_after(&q)) }).collect() }
                else { mv.iter().map(|&(i, k)| { let mut q = p.clone(); q.play(i, k); ((i, k), self.expect(&q)) }).collect() };
            // Where nothing wins (or all do), prefer the network's opinion so the game still goes as far as it can.
            let l = { let mut o = Vec::new(); self.net.moves(p, &self.net.accs(p), &mv, &mut o); o };
            for (x, l) in v.iter_mut().zip(&l) { x.1 += 1e-4 * worth(l, 1.0); }
            v.sort_by(|a, b| b.1.total_cmp(&a.1)); return v;
        }
        let mut l = Vec::new(); self.net.moves(p, &self.net.accs(p), &mv, &mut l);
        let mut v: Vec<_> = mv.iter().zip(&l).map(|(m, l)| (*m, worth(l, self.alpha))).collect();
        v.sort_by(|a, b| b.1.total_cmp(&a.1));
        if width == 0 { return v; }
        v.truncate(width);
        for x in v.iter_mut() { let mut q = p.clone(); q.play(x.0.0, x.0.1); x.1 = self.expect(&q); }
        v.sort_by(|a, b| b.1.total_cmp(&a.1));
        if deep > 1 && p.unseen > self.exact_at + 1 {
            v.truncate(deep);
            for x in v.iter_mut() { let mut q = p.clone(); q.play(x.0.0, x.0.1); x.1 = self.expect2(&q, reply); }
            v.sort_by(|a, b| b.1.total_cmp(&a.1));
        }
        v
    }
    fn expect2(&mut self, p: &Pos, reply: usize) -> f32 {
        let (mut mv, mut l) = (Vec::new(), Vec::new()); let mut sum = 0f32;
        let base = self.net.accs(p);
        for d in 2..100u8 { if p.up[d as usize] == UNSEEN {
            let mut q = p.clone(); q.draw(d); q.moves(&mut mv);
            if mv.is_empty() { continue; }
            let mut b2 = base;
            for k in 0..4 { let s = k >= 2; self.net.change(&mut b2[k], p.view(s), seen_top(p.top[k], k), if s { 101 - d as usize } else { d as usize }, HAND); }
            self.net.moves(&q, &b2, &mv, &mut l);
            let mut v: Vec<_> = mv.iter().zip(&l).map(|(m, l)| (*m, worth(l, self.alpha))).collect();
            v.sort_by(|a, b| b.1.total_cmp(&a.1));
            let mut best = 0f32;
            for x in v.iter().take(reply) { if x.1 < 0.6 * v[0].1 { break; } let mut z = q.clone(); z.play(x.0.0, x.0.1); best = best.max(self.expect(&z)); }
            sum += best;
        } }
        sum / p.unseen as f32
    }
}

/// Plays one deal by search; returns the cards left (0 is a win).
pub fn play_out(s: &mut Search, mut deal: crate::rng::Deal, width: usize, deep: usize, reply: usize) -> usize {
    let mut p = Pos::new(); for _ in 0..7 { p.draw(deal.next().unwrap()); }
    while p.nh > 0 {
        let v = s.rank(&p, width, deep, reply);
        let Some(&((i, k), _)) = v.first() else { break };
        p.play(i, k);
        if let Some(c) = deal.next() { p.draw(c); }
    }
    p.left()
}
