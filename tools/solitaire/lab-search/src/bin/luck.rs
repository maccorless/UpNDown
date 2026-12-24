//! Checks that the luck taken out averages zero, on decks from two different shuffles, by stretch of the game.
use brain::{game::*, net::*, quick::*, rng::*, search::*};
fn main() {
    let net = Net::load("runs/v4.net").play(); let q = std::sync::Arc::new(Quick::new(&net)); let n: u64 = std::env::args().nth(1).unwrap().parse().unwrap();
    let first: u32 = std::env::args().nth(2).map_or(660_000_000, |x| x.parse().unwrap());
    for kind in 0..std::env::args().nth(3).map_or(2, |x| x.parse().unwrap()) {
        let parts: Vec<Vec<[f64; 9]>> = std::thread::scope(|sc| { let h: Vec<_> = (0..2u64).map(|t| { let (net, q) = (&net, q.clone()); sc.spawn(move || {
            let mut s = Search::with(net, q, 0.01, 2); s.look = Look::width(4); let mut out = Vec::new();
            for g in (t..n).step_by(2) {
                let mut d = Deal::new(if kind == 0 { engine_deck(first + g as u32) } else { random_deck(&mut Rng::new(g.wrapping_mul(0x9134_5678_9abc_def1))) });
                let mut p = Pos::new(); for _ in 0..7 { p.draw(d.next().unwrap()); } let mut x = [0f64; 9];
                while p.nh > 0 { let v = s.rank(&p); let Some(&((i, k), _)) = v.first() else { break }; p.play(i, k); let u = p.unseen;
                    if let Some((m, by)) = &s.draws { let l: Vec<f32> = (2..100).filter(|&c| p.up[c] == UNSEEN).map(|c| by[c]).collect(); let a = l.iter().sum::<f32>() / l.len() as f32; assert!((a - m).abs() < 1e-4, "{a} {m}"); }
                    if let Some(c) = d.next() { p.draw(c); if let Some((m, by)) = &s.draws { x[u * 8 / 92] += (by[c as usize] - m) as f64; } } }
                x[8] = (p.left() == 0) as u8 as f64; out.push(x);
            } out }) }).collect(); h.into_iter().map(|x| x.join().unwrap()).collect() });
        let all: Vec<[f64; 9]> = parts.into_iter().flatten().collect(); let m = all.len() as f64;
        for j in 0..9 { let a = all.iter().map(|x| x[j]).sum::<f64>() / m; let sd = (all.iter().map(|x| (x[j] - a).powi(2)).sum::<f64>() / m / m).sqrt(); print!("{:.2}(+-{:.2}) ", a * 100., sd * 196.); }
        let l = all.iter().map(|x| x[..8].iter().sum::<f64>()).collect::<Vec<_>>(); let a = l.iter().sum::<f64>() / m; let sd = (l.iter().map(|x| (x - a).powi(2)).sum::<f64>() / m / m).sqrt(); println!("| kind {kind} luck {:.2} (+-{:.2})", a * 100., sd * 196.);
    }
}
