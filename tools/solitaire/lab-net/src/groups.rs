//! All the plays of a position side by side, each with its value one draw ahead: what the network must tell apart when it chooses.
//! Like `Sample`, a group holds only what a player could write down.
use crate::{game::*, net::*, rng::*, search::*, quick::value, selfplay::Sample};
pub const N: usize = 6;
#[derive(Clone, Copy)] #[repr(C)]
pub struct Group { pub hand: u128, pub unseen: u128, pub top: [u8; 4], pub n: u8, pub pick: u8, pub card: [u8; N], pub pile: [u8; N], pub e: [[u16; HEADS]; N], pub y: [u16; HEADS] }
/// Chances kept as square roots, so small ones stay exact enough.
#[inline] pub fn pack(p: f32) -> u16 { (p.clamp(0.0, 1.0).sqrt() * 65535.0).round() as u16 }
#[inline] pub fn unpack(x: u16) -> f32 { let r = x as f32 / 65535.0; r * r }
pub fn bytes<T>(v: &[T]) -> &[u8] { unsafe { std::slice::from_raw_parts(v.as_ptr() as *const u8, std::mem::size_of_val(v)) } }
pub fn read<T: Copy>(path: &str) -> Vec<T> { let b = std::fs::read(path).unwrap(); let n = b.len() / std::mem::size_of::<T>(); let mut v = Vec::with_capacity(n); unsafe { std::ptr::copy_nonoverlapping(b.as_ptr(), v.as_mut_ptr() as *mut u8, n * std::mem::size_of::<T>()); v.set_len(n); } v }
pub fn pos_of(hand: u128, unseen: u128, top: [u8; 4]) -> Pos {
    let mut p = Pos::new(); p.top = top; p.nh = 0; p.unseen = unseen.count_ones() as usize;
    for c in 2..100u8 { let s = if hand >> c & 1 == 1 { p.hand[p.nh] = c; p.nh += 1; HAND } else if unseen >> c & 1 == 1 { UNSEEN } else { GONE }; p.set(c, s); } p
}
pub fn sample_pos(s: &Sample) -> Pos { pos_of(s.hand, s.unseen, s.top) }

/// `game_search` from selfplay.rs, keeping every play looked at. Now and then a play the network thinks little of is looked at too.
/// With `two`, positions still worth at least `two` also get their best plays' values two draws ahead (`se.look`).
pub fn game(se: &mut Search, two: Option<f32>, mut deal: Deal, eps: f32, lambda: f32, r: &mut Rng, rec: &mut Vec<Group>) -> usize {
    let mut p = Pos::new(); for _ in 0..7 { p.draw(deal.next().unwrap()); }
    let al = se.alpha; let (mut mv, mut out) = (Vec::new(), Vec::new()); let mut path: Vec<(Group, [f32; HEADS], bool)> = Vec::with_capacity(98);
    let won = |q: &Pos| -> [f32; HEADS] { std::array::from_fn(|k| (q.left() <= CUTS[k]) as u8 as f32) };
    loop {
        p.moves(&mut mv); if mv.is_empty() { break; }
        let n = (p.unseen / 16) as u32; se.skip = if n > 1 { Some((n, r.below(n as usize) as u32)) } else { None };
        let root = se.node(&p); root.moves(&se.q, &mv, &mut out);
        let mut c: Vec<((usize, usize), f32)> = mv.iter().zip(&out).map(|(m, l)| (*m, worth(l, al))).collect();
        c.sort_by(|a, b| b.1.total_cmp(&a.1));
        if c.len() > N { if r.unit() < 0.3 { let j = N - 1 + r.below(c.len() - N + 1); c.swap(N - 1, j); } c.truncate(N); }
        let mut look: Vec<((usize, usize), [f32; HEADS], f32)> = c.iter().map(|x| { let mut q = p.clone(); q.play(x.0.0, x.0.1);
            let e = if q.unseen > 0 { let mut n = root.clone(); n.play(&se.q, x.0.0, x.0.1); se.expect_node(&n) } else { let mut m = Vec::new(); q.moves(&mut m); if m.is_empty() { won(&q) } else { let mut o = Vec::new(); se.net.moves(&q, &se.net.accs(&q), &m, &mut o); o.iter().max_by(|a, b| worth(a, al).total_cmp(&worth(b, al))).unwrap().map(sigmoid) } };
            (x.0, e, value(&e, al)) }).collect();
        look.sort_by(|a, b| b.2.total_cmp(&a.2));
        if two.is_some_and(|m| look.len() > 1 && look[0].1[0] >= m && p.unseen > 2) {
            se.skip = None; se.rank(&p);
            // What looking further adds; plays not looked at further get the average of it, so that all stay comparable.
            let more: Vec<_> = se.seen.iter().filter_map(|s| s.2.map(|v| (s.0, s.1, v))).collect();
            if !more.is_empty() { let mean = more.iter().map(|m| m.2 / m.1.max(1e-9)).sum::<f32>() / more.len() as f32;
                for x in look.iter_mut() { let help = x.2 - x.1[0]; let v = match more.iter().find(|m| m.0 == x.0) { Some(m) => m.2, None => x.2 * mean.min(2.0) }; x.1[0] = (v - help).clamp(0.0, 1.0); x.2 = v; }
                look.sort_by(|a, b| b.2.total_cmp(&a.2)); }
        }
        let pick = if look.len() > 1 && r.unit() < eps { let j = 1 + r.below((look.len() - 1).min(2)); if look[j].2 > 0.6 * look[0].2 { j } else { 0 } } else { 0 };
        let (mut h, mut u) = (0u128, 0u128); for c in 2..100 { match p.up[c] { HAND => h |= 1 << c, UNSEEN => u |= 1 << c, _ => {} } }
        let mut g = Group { hand: h, unseen: u, top: p.top, n: look.len() as u8, pick: pick as u8, card: [0; N], pile: [0; N], e: [[0; HEADS]; N], y: [0; HEADS] };
        for (i, x) in look.iter().enumerate() { g.card[i] = p.hand[x.0.0]; g.pile[i] = x.0.1 as u8; g.e[i] = x.1.map(pack); }
        path.push((g, look[pick].1, pick != 0));
        p.play(look[pick].0.0, look[pick].0.1);
        if let Some(c) = deal.next() { p.draw(c); } if p.nh == 0 { break; }
    }
    let left = p.left(); let mut g = won(&p);
    for i in (0..path.len()).rev() {
        let (_, e, off) = path[i]; let y: [f32; HEADS] = std::array::from_fn(|k| lambda * g[k] + (1.0 - lambda) * e[k]);
        path[i].0.y = y.map(pack); rec.push(path[i].0);
        if off && i > 0 { g = path[i - 1].1; } else { g = y; }
    }
    left
}
