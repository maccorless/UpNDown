//! The network's playing weights packed for speed: rows as 16-bit whole numbers (sums are then exact and eight at a time),
//! the small layers as half-precision floats. `Node` keeps the sum for every card that could still become a pile's top, so
//! a play or a draw costs a few row changes instead of adding up a hundred rows.
use crate::{game::*, net::*};
use std::{arch::aarch64::*, rc::Rc};

const RT: usize = PER_TOP + 1; // one more row per top, all zero, so "no row" needs no branch
const ZERO: usize = PER_TOP;
#[derive(Clone, Copy)] #[repr(align(64))] pub struct Sum(pub [i16; D]);
#[repr(align(64))] #[derive(Clone, Copy)] struct Line([u16; 32]);

struct Small { w1: Vec<Line>, b1: Vec<Line>, w2: Vec<Line>, b2: Line, w3: Vec<Line>, b3: [f32; HEADS] }
pub struct Quick { rows: Vec<Sum>, small: Vec<Small>, pub both: bool }
/// A card changing place, as rows to take out and put in; the same for every top.
#[derive(Clone, Copy)] pub struct Chg([usize; 4]);

#[inline(always)] pub fn chg(v: &[u8; 112], c: usize, to: u8) -> Chg {
    let from = v[c]; let a = (c - 2) * 6; let up = v[c + 10];
    let (o1, i1) = (a + code(from, up), if to != 0 { a + code(to, up) } else { ZERO });
    if c >= 12 && v[c - 10] != 0 { let b = (c - 12) * 6; let w = v[c - 10]; Chg([o1, i1, b + code(w, from), b + code(w, to)]) } else { Chg([o1, i1, ZERO, ZERO]) }
}
fn half(x: &[f32]) -> Vec<Line> {
    x.chunks(32).map(|c| { let mut l = Line([0; 32]); for (i, v) in c.iter().enumerate() { unsafe { let h = vcvt_f16_f32(vdupq_n_f32(*v)); l.0[i] = vget_lane_u16::<0>(vreinterpret_u16_f16(h)); } } l }).collect()
}
/// One bit for each of 64 yes-or-no lanes.
#[inline(always)] unsafe fn above(y: &[uint16x8_t; 8]) -> u64 {
    const BITS: [u8; 16] = [1, 2, 4, 8, 16, 32, 64, 128, 1, 2, 4, 8, 16, 32, 64, 128]; let b = vld1q_u8(BITS.as_ptr());
    let g = |i: usize| vandq_u8(vuzp1q_u8(vreinterpretq_u8_u16(y[i]), vreinterpretq_u8_u16(y[i + 1])), b);
    let x = vpaddq_u8(vpaddq_u8(g(0), g(2)), vpaddq_u8(g(4), g(6))); vgetq_lane_u64::<0>(vreinterpretq_u64_u8(vpaddq_u8(x, x)))
}
#[inline(always)] unsafe fn ld(p: *const u16) -> float16x8_t { vreinterpretq_f16_u16(vld1q_u16(p)) }

impl Quick {
    pub fn new(p: &Play) -> Self {
        // Each place in a sum has its own unit, so that four times the largest sum met in some games still fits in 16 bits.
        let mut most = [1f32; D]; let mut r = crate::rng::Rng::new(1); let (mut mv, mut o) = (Vec::new(), Vec::new());
        for _ in 0..40 {
            let mut d = crate::rng::Deal::new(crate::rng::random_deck(&mut r)); let mut z = Pos::new(); for _ in 0..7 { z.draw(d.next().unwrap()); }
            loop {
                let a = p.accs(&z); for x in &a { for i in 0..D { most[i] = most[i].max(x[i].abs()); } }
                z.moves(&mut mv); if mv.is_empty() { break; } p.moves(&z, &a, &mv, &mut o);
                let b = (0..mv.len()).max_by(|&a, &b| o[a][0].total_cmp(&o[b][0])).unwrap(); z.play(mv[b].0, mv[b].1);
                if let Some(c) = d.next() { z.draw(c); }
            }
        }
        let scale: Acc = most.map(|m| 32767.0 / (4.0 * m));
        let mut rows = vec![Sum([0; D]); 101 * RT];
        for t in 0..101 { for k in 0..PER_TOP { for i in 0..D { rows[t * RT + k].0[i] = (p.rows[(t * PER_TOP + k) * D + i] * scale[i]).round().clamp(-32767., 32767.) as i16; } } }
        let turn = |w: &[f32], n: usize, o: usize| { let mut c = vec![0f32; n * o]; for a in 0..o { for i in 0..n { c[i * o + a] = w[a * n + i]; } } c };
        // Layer 3 has 8 outputs: one register per input.
        let small = (0..NB).map(|s| { let d = &p.dense[s]; let mut cols = p.cols[s].clone(); for i in 0..4 * D { for o in 0..H1 { cols[i * H1 + o] /= scale[i % D]; } }
            Small { w1: half(&cols), b1: half(&d.b1), w2: half(&turn(&d.w2, H1, H2)), b2: half(&d.b2)[0], w3: half(&turn(&d.w3, H2, HEADS)), b3: d.b3[..].try_into().unwrap() } }).collect();
        Quick { rows, small, both: false }
    }
    #[inline(always)] pub fn apply(&self, a: &Sum, t: usize, c: &Chg) -> Sum { let mut o = *a; self.apply_in(&mut o, t, c); o }
    #[inline(always)] pub fn apply_in(&self, a: &mut Sum, t: usize, c: &Chg) {
        unsafe {
            let r = self.rows.as_ptr().add(t * RT); let p = a.0.as_mut_ptr();
            let q: [*const i16; 4] = std::array::from_fn(|k| (*r.add(c.0[k])).0.as_ptr());
            for i in (0..D).step_by(8) {
                let x = vsubq_s16(vld1q_s16(p.add(i)), vld1q_s16(q[0].add(i))); let x = vaddq_s16(x, vld1q_s16(q[1].add(i)));
                let x = vsubq_s16(x, vld1q_s16(q[2].add(i))); vst1q_s16(p.add(i), vaddq_s16(x, vld1q_s16(q[3].add(i))));
            }
        }
    }
    pub fn full(&self, v: &[u8; 112], t: usize) -> Sum {
        let r = &self.rows[t * RT..(t + 1) * RT]; let mut a = r[PER_TOP - 1].0;
        for c in 2..100usize { if v[c] != GONE { let x = &r[(c - 2) * 6 + code(v[c], v[c + 10])].0; for i in 0..D { a[i] = a[i].wrapping_add(x[i]); } } }
        Sum(a)
    }
    /// The change alone, to be added to several sums with the same top.
    #[inline(always)] pub fn delta(&self, t: usize, c: &Chg) -> Sum { self.apply(&Sum([0; D]), t, c) }
    /// Logits from four sums (plus four changes) in pile order.
    #[inline(always)] pub fn logits(&self, left: usize, top: &[u8; 4], a: [&Sum; 4], add: Option<[&Sum; 4]>) -> [f32; HEADS] {
        let o = order(top); let m = &self.small[stage(left)]; let x = self.run(m, &o, &a, &add);
        // The game's mirror image: the same sums, read with rising and falling piles changed over.
        if self.both { let y = self.run(m, &[o[2], o[3], o[0], o[1]], &a, &add); std::array::from_fn(|k| 0.5 * (x[k] + y[k])) } else { x }
    }
    #[inline(always)] fn run(&self, m: &Small, o: &[usize; 4], a: &[&Sum; 4], add: &Option<[&Sum; 4]>) -> [f32; HEADS] {
        unsafe {
            let z = vdupq_n_f16_(0.0); let zi = vdupq_n_s16(0);
            let b = m.b1.as_ptr() as *const u16;
            let mut h = [z; 8]; for j in 0..8 { h[j] = ld(b.add(j * 8)); }
            let w = m.w1.as_ptr() as *const u16;
            // Few places in a sum are above zero: list them first, then add up only their columns.
            let mut v = [0i16; 4 * D]; let mut at = [0u16; 4 * D]; let mut n = 0usize;
            for s in 0..4 { let k = o[s]; let p = a[k].0.as_ptr(); let out = v.as_mut_ptr().add(s * D);
                let mut y = [zi; 8]; for i in 0..8 { y[i] = vld1q_s16(p.add(i * 8)); }
                if let Some(d) = add { let e = d[k].0.as_ptr(); for i in 0..8 { y[i] = vaddq_s16(y[i], vld1q_s16(e.add(i * 8))); } }
                for i in 0..8 { vst1q_s16(out.add(i * 8), y[i]); }
                let mut bits = above(&y.map(|x| vcgtq_s16(x, zi)));
                while bits != 0 { *at.get_unchecked_mut(n) = (s * D) as u16 + bits.trailing_zeros() as u16; n += 1; bits &= bits - 1; }
            }
            let col = |i: usize| { let e = *at.get_unchecked(i) as usize; (vcvtq_f16_s16(vld1q_dup_s16(v.as_ptr().add(e))), w.add(e * H1)) };
            let mut i = 0;
            while i + 1 < n { let ((x, c), (x2, c2)) = (col(i), col(i + 1)); for j in 0..8 { h[j] = vfmaq_f16(vfmaq_f16(h[j], ld(c.add(j * 8)), x), ld(c2.add(j * 8)), x2); } i += 2; }
            if i < n { let (x, c) = col(i); for j in 0..8 { h[j] = vfmaq_f16(h[j], ld(c.add(j * 8)), x); } }
            let mut hv = [0u16; H1]; let mut bits = above(&h.map(|x| vcgtq_f16(x, z)));
            for j in 0..8 { vst1q_u16(hv.as_mut_ptr().add(j * 8), vreinterpretq_u16_f16(h[j])); }
            let b = m.b2.0.as_ptr(); let mut g = [z; 4]; for j in 0..4 { g[j] = ld(b.add(j * 8)); }
            let w = m.w2.as_ptr() as *const u16;
            while bits != 0 { let i = bits.trailing_zeros() as usize; bits &= bits - 1;
                let vi = vreinterpretq_f16_u16(vld1q_dup_u16(hv.as_ptr().add(i))); for j in 0..4 { g[j] = vfmaq_f16(g[j], ld(w.add(i * H2 + j * 8)), vi); } }
            let w = m.w3.as_ptr() as *const u16;
            let (mut lo, mut hi) = (vld1q_f32(m.b3.as_ptr()), vld1q_f32(m.b3.as_ptr().add(4)));
            let mut t = z;
            for j in 0..4 { let x = vmaxq_f16(g[j], z);
                let q = |i: usize| ld(w.add((j * 8 + i) * 8));
                t = vfmaq_laneq_f16::<0>(t, q(0), x); t = vfmaq_laneq_f16::<1>(t, q(1), x); t = vfmaq_laneq_f16::<2>(t, q(2), x); t = vfmaq_laneq_f16::<3>(t, q(3), x);
                t = vfmaq_laneq_f16::<4>(t, q(4), x); t = vfmaq_laneq_f16::<5>(t, q(5), x); t = vfmaq_laneq_f16::<6>(t, q(6), x); t = vfmaq_laneq_f16::<7>(t, q(7), x); }
            lo = vaddq_f32(lo, vcvt_f32_f16(vget_low_f16(t))); hi = vaddq_f32(hi, vcvt_high_f32_f16(t));
            let mut y = [0f32; HEADS]; vst1q_f32(y.as_mut_ptr(), lo); vst1q_f32(y.as_mut_ptr().add(4), hi); y
        }
    }
}
#[inline(always)] unsafe fn vdupq_n_f16_(_: f32) -> float16x8_t { vreinterpretq_f16_u16(vdupq_n_u16(0)) }

/// Eight chances from eight logits (a polynomial for e^x, good to about 1e-6).
#[inline(always)] pub fn chances(l: &[f32; HEADS]) -> [f32; HEADS] {
    let mut o = [0f32; HEADS];
    for i in 0..HEADS {
        let x = (-l[i]).clamp(-60.0, 60.0) * std::f32::consts::LOG2_E; let n = x.round_ties_even(); let f = (x - n) * std::f32::consts::LN_2;
        let e = 1.0 + f * (1.0 + f * (0.5 + f * (0.166_666_67 + f * (0.041_666_67 + f * 0.008_333_33))));
        o[i] = 1.0 / (1.0 + e * f32::from_bits(((n as i32 + 127) << 23) as u32));
    }
    o
}
/// What a play is judged by: the chance of winning, plus a little for getting far.
#[inline(always)] pub fn value(p: &[f32; HEADS], alpha: f32) -> f32 { p[0] + alpha * p[1..].iter().sum::<f32>() / (HEADS - 1) as f32 }

/// A position with the sum of each pile, and of each card (by kind of pile) as if it were a top. After a play the cards' sums
/// are only brought up to date where they are asked for; after a draw, all of them.
#[derive(Clone)]
pub struct Node { pub p: Pos, pub pile: [Sum; 4], tab: Rc<Vec<Sum>>, late: Option<[Chg; 2]> }
impl Node {
    pub fn new(q: &Quick, p: &Pos) -> Self {
        let mut tab = vec![Sum([0; D]); 202];
        for c in 2..100 { if p.up[c] != GONE { tab[c] = q.full(&p.up, c); tab[202 - c] = q.full(&p.down, 101 - c); } }
        Node { p: p.clone(), pile: std::array::from_fn(|k| q.full(p.view(k >= 2), seen_top(p.top[k], k))), tab: Rc::new(tab), late: None }
    }
    /// The node of a position a few cards away from this one (the next turn of the same game): the same sums, made sooner.
    pub fn toward(&self, q: &Quick, p: &Pos) -> Node {
        let ch: Vec<u8> = (2..100u8).filter(|&c| self.p.up[c as usize] != p.up[c as usize]).collect();
        if ch.len() > 4 || ch.iter().any(|&c| self.p.up[c as usize] == GONE) { return Node::new(q, p); }
        let mut n = self.clone();
        for c in ch { let to = p.up[c as usize]; let x = n.piles(q, c, to); n.p.set(c, to); n.settle(q, Some(x)); }
        for k in 0..4 { if n.p.top[k] != p.top[k] { n.pile[k] = q.full(p.view(k >= 2), seen_top(p.top[k], k)); } }
        n.p = p.clone(); n
    }
    #[inline(always)] pub fn tab(&self, q: &Quick, s: usize, t: usize) -> Sum { let a = &self.tab[s * 101 + t]; if let Some(l) = &self.late { q.apply(a, t, &l[s]) } else { *a } }
    #[inline] fn piles(&mut self, q: &Quick, c: u8, to: u8) -> [Chg; 2] {
        let ch = [chg(&self.p.up, c as usize, to), chg(&self.p.down, 101 - c as usize, to)];
        for k in 0..4 { q.apply_in(&mut self.pile[k], seen_top(self.p.top[k], k), &ch[k / 2]); } ch
    }
    fn settle(&mut self, q: &Quick, ch: Option<[Chg; 2]>) {
        let mut new = Vec::with_capacity(202); let none = Sum([0; D]);
        for s in 0..2 { for t in 0..101usize { let c = if s == 0 { t } else { 101 - t };
            if self.p.up[c] == GONE { new.push(none); continue; }
            let mut a = self.tab(q, s, t); if let Some(ch) = &ch { q.apply_in(&mut a, t, &ch[s]); } new.push(a);
        } }
        self.tab = Rc::new(new); self.late = None;
    }
    pub fn draw(&mut self, q: &Quick, c: u8) { let ch = self.piles(q, c, HAND); self.settle(q, Some(ch)); self.p.draw(c); }
    pub fn play(&mut self, q: &Quick, i: usize, pile: usize) {
        if self.late.is_some() { self.settle(q, None); }
        let c = self.p.hand[i]; let ch = self.piles(q, c, GONE); self.late = Some(ch);
        self.pile[pile] = self.tab(q, pile / 2, seen_top(c, pile)); self.p.play(i, pile);
    }
    /// Logits after each play in `mv`.
    pub fn moves(&self, q: &Quick, mv: &[(usize, usize)], out: &mut Vec<[f32; HEADS]>) {
        out.clear(); let mut last = usize::MAX; let mut r = self.reply_base(q, 0);
        for &(i, k) in mv { if i != last { r = self.reply_base(q, i); last = i; } out.push(r.logits(q, &self.p, k, None)); }
    }
    #[inline] pub fn reply_base(&self, q: &Quick, i: usize) -> Reply {
        let c = self.p.hand[i]; let v = [c as usize, 101 - c as usize]; let ch = [chg(&self.p.up, v[0], GONE), chg(&self.p.down, v[1], GONE)];
        Reply { c, less: std::array::from_fn(|k| q.apply(&self.pile[k], seen_top(self.p.top[k], k), &ch[k / 2])), fresh: std::array::from_fn(|s| q.apply(&self.tab(q, s, v[s]), v[s], &ch[s])) }
    }
}
/// The sums after a card is played: of the piles it was not played on, and of the pile it was.
#[derive(Clone)]
pub struct Reply { pub c: u8, pub less: [Sum; 4], pub fresh: [Sum; 2] }
impl Reply {
    #[inline(always)] pub fn logits(&self, q: &Quick, p: &Pos, k: usize, add: Option<(&[Sum; 4], &Sum)>) -> [f32; HEADS] {
        let mut top = p.top; top[k] = self.c;
        let a = std::array::from_fn(|j| if j == k { &self.fresh[k / 2] } else { &self.less[j] });
        q.logits(p.left().max(1) - 1, &top, a, add.map(|(d, f)| std::array::from_fn(|j| if j == k { f } else { &d[j] })))
    }
}
