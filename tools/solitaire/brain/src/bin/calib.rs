//! Plays tuning deals and writes, for every decision, what the hint would show and what came of the game:
//! deal, cards left before the play, worth of the chosen play (as shown), 1 if the game was won. Only the robot's own games.
use brain::{game::*, quick::*, rng::*, search::*};
use std::sync::{atomic::{AtomicUsize, Ordering::Relaxed}, Mutex};
include!("../args.rs");
fn main() {
    let net = network("runs/v4.net").play(); let (n, th, first) = (arg("deals", 1000usize), arg("threads", 2usize), arg("first", 0u32)); let q = std::sync::Arc::new(Quick::new(&net));
    let next = AtomicUsize::new(0); let out = Mutex::new(Vec::<(usize, bool, Vec<(usize, f32)>)>::new());
    std::thread::scope(|s| { for _ in 0..th { s.spawn(|| { let mut se = Search::with(&net, q.clone(), arg("alpha", 0.01f32), arg("exact", 2usize)); se.look = look();
        loop { let g = next.fetch_add(1, Relaxed); if g >= n { break; }
            let mut d = Deal::new(engine_deck(650_000_000 + first + g as u32)); let mut p = Pos::deal(&mut d, net.hand); let mut v = Vec::new();
            while p.nh > 0 { let r = se.rank(&p); let Some(&((i, k), w)) = r.first() else { break }; v.push((p.left(), w.min(1.0))); p.play(i, k); if let Some(c) = d.next() { p.draw(c); } }
            out.lock().unwrap().push((first as usize + g, p.left() == 0, v)); } }); } });
    let mut o = out.into_inner().unwrap(); o.sort_by_key(|x| x.0); let w = o.iter().filter(|x| x.1).count(); println!("hand {}: won {w} of {n}", net.hand);
    std::fs::write(arg("save", String::from("runs/calib.txt")), o.iter().flat_map(|(g, w, v)| v.iter().map(move |(l, x)| format!("{g} {l} {x:.5} {}\n", *w as u8))).collect::<String>()).unwrap();
}
