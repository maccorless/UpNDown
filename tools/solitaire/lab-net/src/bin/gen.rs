//! Plays games one draw ahead and writes every position's plays with their values (groups.rs).
use brain::{groups::*, net::*, rng::*, search::*};
include!("../args.rs");
use std::{io::Write, sync::{atomic::{AtomicUsize, Ordering::Relaxed}, Mutex}};
fn main() {
    let net = Net::load(&arg("net", String::from("runs/v3.net"))).play(); let q = std::sync::Arc::new(brain::quick::Quick::new(&net));
    let (out, files, games, th, seed): (String, usize, usize, usize, u64) = (arg("out", "runs/grp".into()), arg("files", 10), arg("games", 4000), arg("threads", 3), arg("seed", 1));
    std::fs::create_dir_all(&out).unwrap();
    for f in arg("first", 0usize)..files { let t = std::time::Instant::now(); let next = AtomicUsize::new(0); let all = Mutex::new((Vec::new(), 0));
        std::thread::scope(|s| { for _ in 0..th { s.spawn(|| { let mut se = Search::with(&net, q.clone(), arg("alpha", 0.005f32), 0); se.look = look(); let two: f32 = arg("from-two", 0.001); let two = if se.look.levels[0].plays > 0 { Some(two) } else { None }; let (mut rec, mut won) = (Vec::new(), 0);
            loop { let g = next.fetch_add(1, Relaxed); if g >= games { break; } let mut r = Rng::new((seed << 40) + ((f * games + g) as u64).wrapping_mul(0x1234_5678_9abd)); let d = Deal::new(random_deck(&mut r));
                won += (game(&mut se, two, d, arg("eps", 0.05f32), arg("lambda", 0.2f32), &mut r, &mut rec) == 0) as usize; }
            let mut a = all.lock().unwrap(); a.0.append(&mut rec); a.1 += won; }); } });
        let (v, won) = all.into_inner().unwrap(); let p = format!("{out}/{seed:03}-{f:04}.grp"); std::fs::File::create(format!("{p}.tmp")).unwrap().write_all(bytes(&v)).unwrap(); std::fs::rename(format!("{p}.tmp"), &p).unwrap();
        println!("{p} {} groups, won {:.2}%, {:.0}s, {:.4} cpu s/game", v.len(), won as f32 * 100.0 / games as f32, t.elapsed().as_secs_f32(), brain::cost::cpu() / ((f + 1 - arg("first", 0usize)) * games) as f64);
    }
}
