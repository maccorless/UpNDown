//! For each pile, a sum of learned rows, one per card still in the game, chosen by (the pile's top, the card, where the card
//! is, where the card ten above it is). The four sums go through two small layers to HEADS chances: that the game ends with
//! at most CUTS[k] cards left. CUTS[0] is 0: a win.
use crate::game::*;
use std::io::{Read, Write};
const fn size(s: Option<&str>, or: usize) -> usize { match s { None => or, Some(s) => { let b = s.as_bytes(); let (mut i, mut n) = (0, 0); while i < b.len() { n = n * 10 + (b[i] - b'0') as usize; i += 1; } n } } }
// Multiples of 16. Set NET_D, NET_H1 or NET_H2 when building to try another size.
pub const D: usize = size(option_env!("NET_D"), 64);
pub const H1: usize = size(option_env!("NET_H1"), 64);
pub const H2: usize = size(option_env!("NET_H2"), 32);
pub const HEADS: usize = 8;
/// Separate small layers for each stretch of the game, by cards left after the play.
pub const NB: usize = size(option_env!("NET_NB"), 1);
#[inline(always)] pub fn stage(left: usize) -> usize { (left * NB / 99).min(NB - 1) }
pub const CUTS: [usize; HEADS] = [0, 1, 3, 6, 12, 20, 35, 55];
/// NET_RICH=1: a card's row also depends on where the card ten below it is. (quick.rs does not know this yet.)
pub const RICH: bool = size(option_env!("NET_RICH"), 0) == 1;
pub const K: usize = if RICH { 18 } else { 6 };
pub const PER_TOP: usize = 98 * K + 1;
pub const ROWS: usize = 101 * PER_TOP;
pub const REL: usize = 200 * K + 1;
pub type Acc = [f32; D];

#[derive(Clone)]
pub struct Dense { pub w1: Vec<f32>, pub b1: Vec<f32>, pub w2: Vec<f32>, pub b2: Vec<f32>, pub w3: Vec<f32>, pub b3: Vec<f32> }
impl Dense {
    pub fn zeros() -> Self { Dense { w1: vec![0.; 4 * D * H1], b1: vec![0.; H1], w2: vec![0.; H1 * H2], b2: vec![0.; H2], w3: vec![0.; H2 * HEADS], b3: vec![0.; HEADS] } }
    pub fn parts(&self) -> [&Vec<f32>; 6] { [&self.w1, &self.b1, &self.w2, &self.b2, &self.w3, &self.b3] }
    pub fn parts_mut(&mut self) -> [&mut Vec<f32>; 6] { [&mut self.w1, &mut self.b1, &mut self.w2, &mut self.b2, &mut self.w3, &mut self.b3] }
}
/// Training weights: `rows` per (top, card, code), `rel` shared by every top at the same distance.
pub struct Net { pub rows: Vec<f32>, pub rel: Vec<f32>, pub dense: Vec<Dense> }
/// Playing weights: rows and rel added together.
pub struct Play { pub rows: Vec<f32>, pub dense: Vec<Dense>, pub cols: Vec<Vec<f32>> }
pub type Part = [f32; H1];

#[inline(always)] pub fn code(own: u8, above: u8) -> usize { (own as usize - 1) * 3 + above as usize }
/// The code of view-card c, which is in state `own`.
#[inline(always)] pub fn code_at(v: &[u8; 112], c: usize, own: u8) -> usize { let k = code(own, v[c + 10]); if RICH { k * 3 + if c >= 12 { v[c - 10] as usize } else { 0 } } else { k } }
#[inline(always)] pub fn row(t: usize, c: usize, code: usize) -> usize { t * PER_TOP + (c - 2) * K + code }
#[inline(always)] pub fn rel_of(t: usize, c: usize, code: usize) -> usize { (c + 100 - t) * K + code }

#[inline(always)] fn add(a: &mut Acc, r: &[f32]) { let r: &[f32; D] = r.try_into().unwrap(); for i in 0..D { a[i] += r[i]; } }
#[inline(always)] fn sub(a: &mut Acc, r: &[f32]) { let r: &[f32; D] = r.try_into().unwrap(); for i in 0..D { a[i] -= r[i]; } }

impl Net {
    pub fn random(seed: u64) -> Self {
        let mut r = crate::rng::Rng::new(seed);
        let mut n = Net { rows: vec![0.; ROWS * D], rel: vec![0.; REL * D], dense: vec![Dense::zeros(); NB] };
        for x in n.rel.iter_mut() { *x = (r.unit() - 0.5) * 0.1; }
        let mut fill = |v: &mut Vec<f32>, fan: usize| { let s = (2.0 / fan as f32).sqrt() * 1.7; for x in v.iter_mut() { *x = (r.unit() - 0.5) * 2.0 * s; } };
        let mut d = Dense::zeros(); fill(&mut d.w1, 4 * D); fill(&mut d.w2, H1); fill(&mut d.w3, H2 * 8); n.dense = vec![d; NB];
        n
    }
    pub fn play(&self) -> Play {
        let mut rows = self.rows.clone();
        for t in 0..101usize {
            for c in 2..100usize { for k in 0..K {
                let (a, b) = (row(t, c, k) * D, rel_of(t, c, k) * D);
                for i in 0..D { rows[a + i] += self.rel[b + i]; }
            } }
            let a = (t * PER_TOP + PER_TOP - 1) * D; let b = (REL - 1) * D;
            for i in 0..D { rows[a + i] += self.rel[b + i]; }
        }
        // The first small layer turned on its side, so a zero in a sum costs nothing.
        let cols = self.dense.iter().map(|d| { let mut cols = vec![0.; 4 * D * H1];
            for o in 0..H1 { for i in 0..4 * D { cols[i * H1 + o] = d.w1[o * 4 * D + i]; } } cols }).collect();
        Play { rows, dense: self.dense.clone(), cols }
    }
    pub fn save(&self, path: &str) {
        let tmp = format!("{path}.tmp");
        let mut f = std::io::BufWriter::new(std::fs::File::create(&tmp).unwrap());
        for x in [D, H1, H2, HEADS + 256 * NB] { f.write_all(&(x as u32).to_le_bytes()).unwrap(); }
        for v in [&self.rows, &self.rel].into_iter().chain(self.dense.iter().flat_map(|d| d.parts())) { for x in v.iter() { f.write_all(&x.to_le_bytes()).unwrap(); } }
        f.flush().unwrap(); drop(f);
        std::fs::rename(&tmp, path).unwrap();
    }
    pub fn load(path: &str) -> Self {
        let mut b = Vec::new(); std::fs::File::open(path).unwrap_or_else(|e| panic!("{path}: {e}")).read_to_end(&mut b).unwrap();
        let head: Vec<u32> = b[..16].chunks(4).map(|c| u32::from_le_bytes(c.try_into().unwrap())).collect();
        // Networks saved with one set of small layers can start one with several.
        let nb = (head[3] as usize / 256).max(1);
        assert!(head[..3] == [D as u32, H1 as u32, H2 as u32] && head[3] as usize % 256 == HEADS && (nb == NB || nb == 1), "network shape {head:?}");
        let mut it = b[16..].chunks_exact(4).map(|c| f32::from_le_bytes(c.try_into().unwrap()));
        let mut n = Net { rows: vec![0.; ROWS * D], rel: vec![0.; REL * D], dense: Vec::new() };
        for x in n.rows.iter_mut() { *x = it.next().unwrap(); }
        for x in n.rel.iter_mut() { *x = it.next().unwrap(); }
        for _ in 0..nb { let mut d = Dense::zeros(); for v in d.parts_mut() { for x in v.iter_mut() { *x = it.next().unwrap(); } } n.dense.push(d); }
        while n.dense.len() < NB { let d = n.dense[0].clone(); n.dense.push(d); }
        assert!(it.next().is_none()); n
    }
}

/// The order the four sums are read in: within a kind, the pile that has moved less first.
#[inline] pub fn order(top: &[u8; 4]) -> [usize; 4] {
    let (a, b) = if top[0] <= top[1] { (0, 1) } else { (1, 0) };
    let (c, d) = if top[2] >= top[3] { (2, 3) } else { (3, 2) };
    [a, b, c, d]
}

#[inline(always)]
pub fn dot(a: &[f32], b: &[f32]) -> f32 {
    const L: usize = 16;
    let mut s = [0f32; L];
    for (x, y) in a.chunks_exact(L).zip(b.chunks_exact(L)) { for i in 0..L { s[i] = x[i].mul_add(y[i], s[i]); } }
    s.iter().sum()
}
const _: () = assert!(D % 16 == 0 && H1 % 16 == 0 && H2 % 16 == 0);
#[inline] pub fn sigmoid(x: f32) -> f32 { 1.0 / (1.0 + (-x).exp()) }

impl Dense {
    /// Logits from the first layer's four shares.
    #[inline]
    pub fn finish(&self, a: [&Part; 4]) -> [f32; HEADS] {
        let mut h = [0f32; H1]; let b: &[f32; H1] = self.b1[..].try_into().unwrap();
        for i in 0..H1 { h[i] = (a[0][i] + a[1][i] + a[2][i] + a[3][i] + b[i]).max(0.0); }
        let mut g = [0f32; H2];
        for o in 0..H2 { g[o] = (dot(&self.w2[o * H1..(o + 1) * H1], &h) + self.b2[o]).max(0.0); }
        let mut y = [0f32; HEADS];
        for o in 0..HEADS { y[o] = dot(&self.w3[o * H2..(o + 1) * H2], &g) + self.b3[o]; }
        y
    }
    /// Logits from four sums already in reading order.
    #[inline]
    pub fn logits(&self, a: [&Acc; 4]) -> [f32; HEADS] {
        let mut x = [0f32; 4 * D];
        for k in 0..4 { for i in 0..D { x[k * D + i] = a[k][i].max(0.0); } }
        let mut h = [0f32; H1];
        for o in 0..H1 { h[o] = (dot(&self.w1[o * 4 * D..(o + 1) * 4 * D], &x) + self.b1[o]).max(0.0); }
        let mut g = [0f32; H2];
        for o in 0..H2 { g[o] = (dot(&self.w2[o * H1..(o + 1) * H1], &h) + self.b2[o]).max(0.0); }
        let mut y = [0f32; HEADS];
        for o in 0..HEADS { y[o] = dot(&self.w3[o * H2..(o + 1) * H2], &g) + self.b3[o]; }
        y
    }
}
impl Play {
    /// What one pile's sum gives the first small layer when it is read in place `slot`.
    #[inline]
    pub fn part(&self, b: usize, slot: usize, a: &Acc) -> Part {
        let mut h = [0f32; H1];
        for i in 0..D { let v = a[i]; if v > 0.0 { let c: &[f32; H1] = self.cols[b][(slot * D + i) * H1..(slot * D + i + 1) * H1].try_into().unwrap(); for j in 0..H1 { h[j] = c[j].mul_add(v, h[j]); } } }
        h
    }
    #[inline(always)] pub fn r(&self, i: usize) -> &[f32] { &self.rows[i * D..(i + 1) * D] }
    pub fn full(&self, v: &[u8; 112], t: usize) -> Acc {
        let mut a = [0f32; D];
        add(&mut a, self.r(t * PER_TOP + PER_TOP - 1));
        for c in 2..100usize { if v[c] != 0 { add(&mut a, self.r(row(t, c, code_at(v, c, v[c])))); } }
        a
    }
    /// Changes a sum for view-card c going from state `v[c]` to `to` (v is the position before).
    #[inline(always)]
    pub fn change(&self, a: &mut Acc, v: &[u8; 112], t: usize, c: usize, to: u8) {
        if v[c] != 0 { sub(a, self.r(row(t, c, code_at(v, c, v[c])))); }
        if to != 0 { add(a, self.r(row(t, c, code_at(v, c, to)))); }
        if RICH {
            let mut w = *v; w[c] = to;
            for n in [c.wrapping_sub(10), c + 10] { if (2..100).contains(&n) && v[n] != 0 { sub(a, self.r(row(t, n, code_at(v, n, v[n])))); add(a, self.r(row(t, n, code_at(&w, n, v[n])))); } }
        } else if c >= 12 && v[c - 10] != 0 { sub(a, self.r(row(t, c - 10, code(v[c - 10], v[c])))); add(a, self.r(row(t, c - 10, code(v[c - 10], to)))); }
    }
    pub fn accs(&self, p: &Pos) -> [Acc; 4] { std::array::from_fn(|k| self.full(p.view(k >= 2), seen_top(p.top[k], k))) }
    pub fn eval(&self, p: &Pos) -> [f32; HEADS] { let a = self.accs(p); let o = order(&p.top); self.dense[stage(p.left())].logits([&a[o[0]], &a[o[1]], &a[o[2]], &a[o[3]]]) }
    /// Logits for every play in `moves`, from the sums of the position before it.
    pub fn moves(&self, p: &Pos, base: &[Acc; 4], moves: &[(usize, usize)], out: &mut Vec<[f32; HEADS]>) {
        out.clear(); let b = stage(p.left().max(1) - 1);
        let mut last = usize::MAX;
        let mut less = [[0f32; D]; 4];
        let mut fresh = [[0f32; D]; 2]; let mut have = [false; 2];
        let (mut lp, mut fp): ([[Option<Part>; 2]; 4], [[Option<Part>; 2]; 2]) = Default::default();
        for &(i, pile) in moves {
            let c = p.hand[i] as usize;
            if i != last {
                last = i; have = [false; 2]; lp = Default::default(); fp = Default::default();
                for k in 0..4 { let d = k >= 2; less[k] = base[k]; self.change(&mut less[k], p.view(d), seen_top(p.top[k], k), if d { 101 - c } else { c }, GONE); }
            }
            let d = pile >= 2; let di = d as usize; let vc = if d { 101 - c } else { c };
            if !have[di] { have[di] = true; let mut a = self.full(p.view(d), vc); self.change(&mut a, p.view(d), vc, vc, GONE); fresh[di] = a; }
            let mut top = p.top; top[pile] = c as u8;
            let o = order(&top);
            out.push(self.dense[b].finish(self.gather(b, &o, pile, &less, &fresh[di], &mut lp, &mut fp[di])));
        }
    }
    /// The four shares for a play on `pile`, worked out once per card and place and kept in `lp` and `fp`.
    #[inline]
    pub fn gather<'a>(&self, b: usize, o: &[usize; 4], pile: usize, less: &[Acc; 4], fresh: &Acc, lp: &'a mut [[Option<Part>; 2]; 4], fp: &'a mut [Option<Part>; 2]) -> [&'a Part; 4] {
        for (slot, &k) in o.iter().enumerate() {
            let c = if k == pile { &mut fp[slot & 1] } else { &mut lp[k][slot & 1] };
            if c.is_none() { *c = Some(self.part(b, slot, if k == pile { fresh } else { &less[k] })); }
        }
        std::array::from_fn(|slot| { let k = o[slot]; (if k == pile { &fp[slot & 1] } else { &lp[k][slot & 1] }).as_ref().unwrap() })
    }
}
