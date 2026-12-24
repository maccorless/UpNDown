//! Self-play games that yield training samples. A sample is what a player could write down after a play; its target is what came of the game.
use crate::{game::*, net::*, rng::*, search::Search};
#[derive(Clone, Copy)]
#[repr(C)]
pub struct Sample { pub hand: u128, pub unseen: u128, pub top: [u8; 4], pub y: [f32; HEADS] }

fn probs(l: &[f32; HEADS]) -> [f32; HEADS] { std::array::from_fn(|k| sigmoid(l[k])) }
fn worth(p: &[f32; HEADS], alpha: f32) -> f32 { p[0] + alpha * p[1..].iter().sum::<f32>() / (HEADS - 1) as f32 }

/// One game. With `rec`, adds its afterstates and their targets (TD(lambda), cut where a play was exploratory).
pub fn game(net: &Play, mut deal: Deal, alpha: f32, eps: f32, lambda: f32, r: &mut Rng, rec: Option<&mut Vec<Sample>>) -> usize {
    let mut p = Pos::new();
    for _ in 0..7 { p.draw(deal.next().unwrap()); }
    let (mut mv, mut out) = (Vec::with_capacity(32), Vec::with_capacity(32));
    let mut path: Vec<(Sample, [f32; HEADS], [f32; HEADS], bool)> = Vec::with_capacity(98);
    loop {
        p.moves(&mut mv);
        if mv.is_empty() { break; }
        let base = net.accs(&p);
        net.moves(&p, &base, &mv, &mut out);
        let ps: Vec<[f32; HEADS]> = out.iter().map(probs).collect();
        let us: Vec<f32> = ps.iter().map(|q| worth(q, alpha)).collect();
        let best = (0..mv.len()).max_by(|&a, &b| us[a].total_cmp(&us[b])).unwrap();
        let mut pick = best;
        if eps > 0.0 && r.unit() < eps {
            // A near-best play, more likely the nearer it is.
            let t = 0.15 * us[best].max(1e-6);
            let w: Vec<f32> = us.iter().map(|u| ((u - us[best]) / t).exp()).collect();
            let mut x = r.unit() * w.iter().sum::<f32>();
            for (i, v) in w.iter().enumerate() { x -= v; if x <= 0.0 { pick = i; break; } }
        }
        p.play(mv[pick].0, mv[pick].1);
        if rec.is_some() {
            let (mut h, mut u) = (0u128, 0u128);
            for c in 2..100 { match p.up[c] { HAND => h |= 1 << c, UNSEEN => u |= 1 << c, _ => {} } }
            path.push((Sample { hand: h, unseen: u, top: p.top, y: [0.; HEADS] }, ps[pick], ps[best], pick != best));
        }
        if let Some(c) = deal.next() { p.draw(c); }
        if p.nh == 0 { break; }
    }
    let left = p.left();
    if let Some(rec) = rec {
        let mut g: [f32; HEADS] = std::array::from_fn(|k| (left <= CUTS[k]) as u8 as f32);
        for i in (0..path.len()).rev() {
            path[i].0.y = g; rec.push(path[i].0);
            let (_, own, best, off) = path[i];
            if off { g = best; } else { for k in 0..HEADS { g[k] = lambda * g[k] + (1.0 - lambda) * own[k]; } }
        }
    }
    left
}

/// One game played with one draw of look-ahead over the `width` best plays. The target of each afterstate mixes what came of
/// the game with the average, over every card that could have been drawn, of the best reply: far less luck in it than one game.
pub fn game_search(se: &mut Search, mut deal: Deal, eps: f32, lambda: f32, width: usize, r: &mut Rng, rec: &mut Vec<Sample>) -> usize {
    let mut p = Pos::new(); for _ in 0..7 { p.draw(deal.next().unwrap()); }
    let alpha = se.alpha;
    let (mut mv, mut out) = (Vec::with_capacity(32), Vec::with_capacity(32));
    let mut path: Vec<(Sample, [f32; HEADS], bool)> = Vec::with_capacity(98);
    loop {
        p.moves(&mut mv); if mv.is_empty() { break; }
        let n = (p.unseen / 16) as u32; se.skip = if n > 1 { Some((n, r.below(n as usize) as u32)) } else { None };
        let root = se.node(&p); root.moves(&se.q, &mv, &mut out);
        let mut c: Vec<((usize, usize), f32)> = mv.iter().zip(&out).map(|(m, l)| (*m, worth(&probs(l), alpha))).collect();
        c.sort_by(|a, b| b.1.total_cmp(&a.1)); c.truncate(width);
        let cut = c[0].1 * 0.5; c.retain(|x| x.1 >= cut);
        let mut look: Vec<((usize, usize), [f32; HEADS], f32)> = c.iter().map(|x| { let mut q = p.clone(); q.play(x.0.0, x.0.1);
            let e = if q.left() == 0 { [1.; HEADS] } else if q.unseen == 0 { let mut m2 = Vec::new(); q.moves(&mut m2); if m2.is_empty() { std::array::from_fn(|k| (q.left() <= CUTS[k]) as u8 as f32) } else { let mut o = Vec::new(); se.net.moves(&q, &se.net.accs(&q), &m2, &mut o); probs(o.iter().max_by(|a, b| worth(&probs(a), alpha).total_cmp(&worth(&probs(b), alpha))).unwrap()) } } else { let mut n = root.clone(); n.play(&se.q, x.0.0, x.0.1); se.expect_node(&n) };
            (x.0, e, worth(&e, alpha)) }).collect();
        look.sort_by(|a, b| b.2.total_cmp(&a.2));
        // Now and then the second or third best, for variety. Its target is still what best play would make of it.
        let pick = if look.len() > 1 && r.unit() < eps { let j = 1 + r.below((look.len() - 1).min(2)); if look[j].2 > 0.6 * look[0].2 { j } else { 0 } } else { 0 };
        p.play(look[pick].0.0, look[pick].0.1);
        let (mut h, mut u) = (0u128, 0u128);
        for c in 2..100 { match p.up[c] { HAND => h |= 1 << c, UNSEEN => u |= 1 << c, _ => {} } }
        path.push((Sample { hand: h, unseen: u, top: p.top, y: [0.; HEADS] }, look[pick].1, pick != 0));
        if let Some(c) = deal.next() { p.draw(c); }
        if p.nh == 0 { break; }
    }
    let left = p.left();
    let mut g: [f32; HEADS] = std::array::from_fn(|k| (left <= CUTS[k]) as u8 as f32);
    for i in (0..path.len()).rev() {
        let (_, e, off) = path[i];
        let y: [f32; HEADS] = std::array::from_fn(|k| lambda * g[k] + (1.0 - lambda) * e[k]);
        path[i].0.y = y; rec.push(path[i].0);
        // After a play made for variety, the game no longer says what the position before it is worth.
        if off && i > 0 { g = path[i - 1].1; } else { g = y; }
    }
    left
}


/// Positions on disk, as they lie in memory (this machine only).
pub fn write_samples(path: &str, v: &[Sample]) { let b = unsafe { std::slice::from_raw_parts(v.as_ptr() as *const u8, std::mem::size_of_val(v)) }; std::fs::write(path, b).unwrap(); }
pub fn read_samples(path: &str) -> Vec<Sample> {
    let b = std::fs::read(path).unwrap(); let n = b.len() / std::mem::size_of::<Sample>(); let mut v: Vec<Sample> = Vec::with_capacity(n);
    unsafe { std::ptr::copy_nonoverlapping(b.as_ptr(), v.as_mut_ptr() as *mut u8, n * std::mem::size_of::<Sample>()); v.set_len(n); } v
}
