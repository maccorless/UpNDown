//! How often a network wins with a given look-ahead, on set-aside development deals (engine seeds 650,000,000 up).
//! `--save f` writes one line per deal (deal, cards left), so two runs can be compared deal by deal with `pairs.py`.
use brain::{net::*, quick::*, rng::*, search::*};
use std::sync::{atomic::{AtomicUsize, Ordering::Relaxed}, Mutex};
include!("../args.rs");
/// Written every hundred deals, so a run that is cut short still counts.
fn save(x: &[(usize, usize, f32)]) { let f = arg("save", String::new()); if !f.is_empty() { std::fs::write(f, x.iter().map(|a| format!("{} {} {:.5}\n", a.0, a.1, a.2)).collect::<String>()).unwrap(); } }
fn main() {
    let net = Net::load(&arg("net", String::from("runs/a.net"))).play();
    let (n, th, first) = (arg("deals", 1000usize), arg("threads", 2usize), arg("first", 0u32));
    let look = look();
    let (ex, al, limit, both) = (arg("exact", 2usize), arg("alpha", 0.01f32), arg("seconds", 1e9f32), arg("both", 0u32) == 1);
    let mut q = Quick::new(&net); q.both = both; let q = std::sync::Arc::new(q);
    let next = AtomicUsize::new(0); let out = Mutex::new(Vec::<(usize, usize, f32)>::new()); let t = std::time::Instant::now(); let (c0, u0) = (brain::cost::cpu(), brain::cost::used());
    std::thread::scope(|s| { for _ in 0..th { s.spawn(|| { let mut se = Search::with(&net, q.clone(), al, ex); se.look = look;
        loop { let g = next.fetch_add(1, Relaxed); if g >= n || t.elapsed().as_secs_f32() > limit { break; }
            let (l, luck) = play_out(&mut se, Deal::new(engine_deck(650_000_000 + first + g as u32))); let mut o = out.lock().unwrap(); o.push((first as usize + g, l, luck)); if o.len() % 100 == 0 { save(&o); eprintln!("{} of {}", o.iter().filter(|x| x.1 == 0).count(), o.len()); } } }); } });
    let mut x = out.into_inner().unwrap(); x.sort_by_key(|a| a.0); let m = x.len() as f64; let w = x.iter().filter(|a| a.1 == 0).count(); let p = w as f64 / m; let u = brain::cost::used();
    save(&x);
    let y: Vec<f64> = x.iter().map(|a| (a.1 == 0) as u8 as f64 - a.2 as f64).collect(); let my = y.iter().sum::<f64>() / m; let sy = (y.iter().map(|v| (v - my).powi(2)).sum::<f64>() / m / m).sqrt();
    print!("luck taken out {:.2}% (+-{:.2}); ", my * 100.0, sy * 196.0);
    println!("won {w}/{m} = {:.2}% (+-{:.2}) left {:.1}  {:.3} cpu s/game, {:.2}G ins {:.2}G cycles/game", p * 100.0, 196.0 * (p * (1.0 - p) / m).sqrt(), x.iter().map(|a| a.1).sum::<usize>() as f64 / m,
        (brain::cost::cpu() - c0) / m, (u.0 - u0.0) as f64 / m / 1e9, (u.1 - u0.1) as f64 / m / 1e9);
}
