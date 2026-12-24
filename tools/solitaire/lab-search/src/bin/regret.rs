//! What a setting's choices lose against a much deeper look, position by position: far less noisy than win rates.
//! `--make f` writes positions with the deep look's value of every play; without it, `--file f` measures the given setting.
use brain::{game::*, net::*, quick::*, rng::*, search::*};
use std::sync::{atomic::{AtomicUsize, Ordering::Relaxed}, Arc, Mutex};
include!("../args.rs");
fn mask(p: &Pos, s: u8) -> u128 { (2..100).filter(|&c| p.up[c] == s).map(|c| 1u128 << c).sum() }
fn read(h: &str, u: &str, t: &str) -> Pos {
    let mut p = Pos::new(); let (h, u): (u128, u128) = (h.parse().unwrap(), u.parse().unwrap()); let t: Vec<u8> = t.split(',').map(|x| x.parse().unwrap()).collect(); p.top = t.try_into().unwrap();
    for c in 2..100u8 { if u >> c & 1 == 0 { p.set(c, GONE); } if h >> c & 1 == 1 { p.set(c, HAND); p.hand[p.nh] = c; p.nh += 1; } } p.unseen = u.count_ones() as usize; p
}
fn main() {
    let net = Net::load(&arg("net", String::from("runs/v1.net"))).play(); let q = Arc::new(Quick::new(&net)); let (th, n) = (arg("threads", 2usize), arg("n", 400usize));
    let file = arg("file", String::new()); let make = arg("make", 0u32) == 1; let next = AtomicUsize::new(0); let ex = arg("exact", 2usize);
    let see = |g: usize| -> Option<Pos> { // one position from the middle of game g, played one or two draws ahead
        let mut r = Rng::new(77_000 + g as u64); let mut d = Deal::new(random_deck(&mut r)); let mut s = Search::with(&net, q.clone(), 0.01, 2); s.look = Look::width(4); s.look.levels[0] = Level { plays: 2, near: 0.7, draws: 8, replies: 2, gap: 0.6, sure: 1.5, further: 0, close: 0.0, inner: 8 };
        let mut p = Pos::new(); for _ in 0..7 { p.draw(d.next().unwrap()); } let stop = r.below(86);
        for _ in 0..stop { let v = s.rank(&p); let &((i, k), _) = v.first()?; p.play(i, k); if let Some(c) = d.next() { p.draw(c); } }
        let v = s.rank(&p); if v.len() > 1 && v[0].1 > 0.003 { Some(p) } else { None } };
    if make {
        let out = Mutex::new(Vec::<String>::new());
        std::thread::scope(|s| { for _ in 0..th { s.spawn(|| { loop { if out.lock().unwrap().len() >= n { break; } let g = next.fetch_add(1, Relaxed); let Some(p) = see(g) else { continue };
            let mut se = Search::with(&net, q.clone(), 0.01, 3); se.look = look(); let v = se.rank(&p);
            let mut o = out.lock().unwrap(); o.push(format!("{} {} {} {}", mask(&p, HAND), mask(&p, UNSEEN), p.top.map(|t| t.to_string()).join(","), v.iter().map(|x| format!("{}:{}:{:.6}", p.hand[x.0.0], x.0.1, x.1)).collect::<Vec<_>>().join(" "))); std::fs::write(&file, o.join("\n")).unwrap(); } }); } });
        return;
    }
    let text = std::fs::read_to_string(&file).unwrap(); let lines: Vec<&str> = text.lines().collect();
    let sum = Mutex::new((0f64, 0f64, 0usize, 0usize, [0f64; 3], [0usize; 3])); let work = Mutex::new((0u64, 0f64));
    std::thread::scope(|s| { for _ in 0..th { s.spawn(|| loop { let i = next.fetch_add(1, Relaxed); if i >= lines.len() { break; }
        let mut it = lines[i].split(' '); let p = read(it.next().unwrap(), it.next().unwrap(), it.next().unwrap()); let gold: Vec<(u8, usize, f64)> = it.map(|x| { let v: Vec<&str> = x.split(':').collect(); (v[0].parse().unwrap(), v[1].parse().unwrap(), v[2].parse().unwrap()) }).collect();
        let best = gold.iter().fold(0f64, |a, b| a.max(b.2)); let mut se = Search::with(&net, q.clone(), 0.01, ex); se.look = look();
        let v = se.rank(&p); let (c, k) = (p.hand[v[0].0.0], v[0].0.1);
        // A play the deep look left out counts as the worst it did look at.
        let got = gold.iter().find(|x| x.0 == c && x.1 == k).map_or(gold.iter().fold(1f64, |a, b| a.min(b.2)), |x| x.2);
        let l = best - got; let part = if p.unseen > 60 { 0 } else if p.unseen > 30 { 1 } else { 2 };
        let mut x = sum.lock().unwrap(); x.0 += l; x.1 += l * l; x.2 += (l > 1e-6) as usize; x.3 += 1; x.4[part] += l; x.5[part] += 1; work.lock().unwrap().0 += se.evals; }); } });
    let x = sum.into_inner().unwrap(); let m = x.3 as f64; let w = work.into_inner().unwrap();
    println!("lost a play {:.6} (+-{:.6}), other choice {}/{}, by unseen >60 {:.6} >30 {:.6} rest {:.6}, {:.0} looks a play", x.0 / m, 1.96 * (x.1 / m - (x.0 / m).powi(2)).sqrt() / m.sqrt(), x.2, x.3, x.4[0] / x.5[0] as f64, x.4[1] / x.5[1] as f64, x.4[2] / x.5[2] as f64, w.0 as f64 / m);
}
