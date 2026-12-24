//! Self-play training. Each round: play games with the current network, work out targets, learn from them, repeat.
use brain::{game::*, net::*, rng::*, selfplay::*};
use std::sync::{atomic::{AtomicUsize, Ordering::Relaxed}, Mutex};
use std::time::Instant;

fn arg<T: std::str::FromStr>(name: &str, default: T) -> T {
    let a: Vec<String> = std::env::args().collect();
    a.iter().position(|x| x == &format!("--{name}")).and_then(|i| a.get(i + 1)).and_then(|v| v.parse().ok()).unwrap_or(default)
}
struct Shared(*mut f32);
unsafe impl Sync for Shared {}
impl Shared { fn p(&self) -> *mut f32 { self.0 } }

struct Adam { m: Dense, v: Dense, t: i32 }

fn learn(net: &mut Net, col: &mut Vec<f32>, adam: &mut Adam, data: &[Sample], order_: &[u32], lr: f32, lr_rows: f32, threads: usize) -> f64 {
    const MB: usize = 128;
    let rows = Shared(net.rows.as_mut_ptr()); let rel = Shared(net.rel.as_mut_ptr()); let colp = Shared(col.as_mut_ptr());
    let dense = Mutex::new((net.dense.clone(), adam));
    let next = AtomicUsize::new(0); let loss = Mutex::new(0f64);
    std::thread::scope(|s| { for th in 0..threads { let (rows, rel, colp, dense, next, loss) = (&rows, &rel, &colp, &dense, &next, &loss);
        s.spawn(move || {
            let mut rng = Rng::new(th as u64 * 7919 + data.len() as u64);
            let mut total = 0f64;
            let mut idx: [Vec<(u32, u32)>; 4] = Default::default();
            loop {
                let at = next.fetch_add(MB, Relaxed);
                if at >= order_.len() { break; }
                let w = dense.lock().unwrap().0.clone();
                let mut g = Dense::zeros();
                let batch = &order_[at..(at + MB).min(order_.len())];
                for &si in batch {
                    let sm = &data[si as usize];
                    // The game is the same in a mirror, so half the samples are learned mirrored.
                    let flip = rng.next() & 1 == 1;
                    let mut p = Pos::new(); p.top = sm.top;
                    for c in 2..100u8 { p.set(c, if sm.hand >> c & 1 == 1 { HAND } else if sm.unseen >> c & 1 == 1 { UNSEEN } else { GONE }); }
                    let o = order(&p.top);
                    let mut a = [[0f32; D]; 4];
                    for k in 0..4 {
                        let q = o[if flip { k ^ 2 } else { k }];
                        let v = p.view(q >= 2); let t = seen_top(p.top[q], q);
                        idx[k].clear();
                        idx[k].push(((t * PER_TOP + PER_TOP - 1) as u32, (REL - 1) as u32));
                        for c in 2..100usize { if v[c] != 0 { let cd = code(v[c], v[c + 10]); idx[k].push((row(t, c, cd) as u32, rel_of(t, c, cd) as u32)); } }
                        for &(x, y) in &idx[k] { unsafe {
                            let (x, y) = (rows.p().add(x as usize * D), rel.p().add(y as usize * D));
                            for i in 0..D { a[k][i] += *x.add(i) + *y.add(i); }
                        } }
                    }
                    let mut x = [0f32; 4 * D];
                    for k in 0..4 { for i in 0..D { x[k * D + i] = a[k][i].max(0.0); } }
                    let mut h = [0f32; H1];
                    for q in 0..H1 { h[q] = (dot(&w.w1[q * 4 * D..(q + 1) * 4 * D], &x) + w.b1[q]).max(0.0); }
                    let mut e = [0f32; H2];
                    for q in 0..H2 { e[q] = (dot(&w.w2[q * H1..(q + 1) * H1], &h) + w.b2[q]).max(0.0); }
                    let (mut dh, mut de, mut dx) = ([0f32; H1], [0f32; H2], [0f32; 4 * D]);
                    for q in 0..HEADS {
                        let l = dot(&w.w3[q * H2..(q + 1) * H2], &e) + w.b3[q]; let pr = sigmoid(l);
                        if q == 0 { let y = sm.y[0]; let pc = pr.clamp(1e-7, 1.0 - 1e-6); total -= (y * pc.ln() + (1.0 - y) * (1.0 - pc).ln()) as f64; }
                        let d = (pr - sm.y[q]) * if q == 0 { 1.0 } else { 0.2 };
                        g.b3[q] += d;
                        for i in 0..H2 { g.w3[q * H2 + i] += d * e[i]; de[i] += d * w.w3[q * H2 + i]; }
                    }
                    for q in 0..H2 { if e[q] > 0.0 { let d = de[q]; g.b2[q] += d; for i in 0..H1 { g.w2[q * H1 + i] += d * h[i]; dh[i] += d * w.w2[q * H1 + i]; } } }
                    for q in 0..H1 { if h[q] > 0.0 { let d = dh[q]; g.b1[q] += d; for i in 0..4 * D { g.w1[q * 4 * D + i] += d * x[i]; dx[i] += d * w.w1[q * 4 * D + i]; } } }
                    for k in 0..4 {
                        let mut step = [0f32; D];
                        for i in 0..D { let gr = if a[k][i] > 0.0 { dx[k * D + i] } else { 0.0 }; unsafe {
                            let c = colp.p().add(i); *c = *c * 0.99999 + 0.00001 * gr * gr; step[i] = lr_rows * gr / ((*c).sqrt() + 1e-8);
                        } }
                        for &(x, y) in &idx[k] { unsafe {
                            let (x, y) = (rows.p().add(x as usize * D), rel.p().add(y as usize * D));
                            for i in 0..D { *x.add(i) -= step[i]; *y.add(i) -= 0.1 * step[i]; }
                        } }
                    }
                }
                let n = batch.len() as f32;
                let mut lock = dense.lock().unwrap();
                let (dn, ad) = &mut *lock;
                ad.t += 1; let (c1, c2) = (1.0 - 0.9f32.powi(ad.t.min(10000)), 1.0 - 0.999f32.powi(ad.t.min(100000)));
                let Adam { m, v, .. } = &mut **ad;
                for (((w, g), m), v) in dn.parts_mut().into_iter().zip(g.parts()).zip(m.parts_mut()).zip(v.parts_mut()) {
                    for i in 0..w.len() { let gr = g[i] / n; m[i] = 0.9 * m[i] + 0.1 * gr; v[i] = 0.999 * v[i] + 0.001 * gr * gr; w[i] -= lr * (m[i] / c1) / ((v[i] / c2).sqrt() + 1e-8); }
                }
            }
            *loss.lock().unwrap() += total;
        });
    } });
    net.dense = dense.into_inner().unwrap().0;
    let l = *loss.lock().unwrap(); l / order_.len() as f64
}

fn main() {
    let (rounds, games, threads) = (arg("rounds", 400usize), arg("games", 20000usize), arg("threads", 7usize));
    let (lr0, lrr0, eps, keep) = (arg("lr", 1e-3f32), arg("lr-rows", 2e-4f32), arg("eps", 0.03f32), arg("keep", 3usize));
    let (lam0, lam1) = (arg("lambda", 0.9f32), arg("lambda-end", 0.6f32));
    let width = arg("search", 0usize);
    let alpha_end = arg("alpha-end", 0.01f32); let alpha0 = arg("alpha", 1.0f32); let final_lr = arg("lr-end", 0.1f32);
    let out: String = arg("out", "runs/a.net".into()); let from: String = arg("from", String::new());
    std::fs::create_dir_all("runs").unwrap();
    let mut net = if from.is_empty() { Net::random(1) } else { Net::load(&from) };
    // `--hand n` with `--from`: start from a network made for another hand and make it one for this hand.
    let was = net.hand; net.hand = arg("hand", was); if net.hand != was || net.hand != USUAL { println!("a hand of {}{}", net.hand, if from.is_empty() { String::new() } else { format!(", starting from a network for {was}") }); }
    let mut col = vec![1e-4f32; D]; let mut adam = Adam { m: Dense::zeros(), v: Dense::zeros(), t: 0 };
    let mut buf: std::collections::VecDeque<Vec<Sample>> = Default::default();
    let mut master = Rng::new(arg("seed", 12345u64)); let t0 = Instant::now();
    let save: String = arg("save", String::new()); if !save.is_empty() { std::fs::create_dir_all(&save).unwrap(); }
    // Learning from positions already on disk: all files but the newest to learn from, the newest to judge by.
    let fit: String = arg("fit", String::new());
    if !fit.is_empty() {
        let mut files: Vec<_> = std::fs::read_dir(&fit).unwrap().map(|e| e.unwrap().path().to_string_lossy().to_string()).filter(|f| f.ends_with(".pos")).collect(); files.sort();
        let test = read_samples(&files.pop().unwrap()); if let Some(x) = test.iter().find(|x| x.unseen != 0) { assert_eq!(x.hand.count_ones() as usize + 1, net.hand, "positions from games with another hand"); } let last = arg("last", 1000usize); let files: Vec<_> = files.iter().rev().take(last).cloned().collect();
        let per = arg("group", 8usize); let total = rounds * files.len();
        let mut done = 0; for epoch in 0..rounds {
            let mut fs = files.clone(); for i in (1..fs.len()).rev() { fs.swap(i, master.below(i + 1)); }
            let mut loss = 0.0;
            for g in fs.chunks(per) { let data: Vec<Sample> = g.iter().flat_map(|f| read_samples(f)).collect(); let mut ord: Vec<u32> = (0..data.len() as u32).collect(); for i in (1..ord.len()).rev() { let j = master.below(i + 1); ord.swap(i, j); }
                let f = done as f32 / total as f32; let cool = if f < 0.3 { 1.0 } else { final_lr.powf((f - 0.3) / 0.7) };
                loss = learn(&mut net, &mut col, &mut adam, &data, &ord, lr0 * cool, lrr0 * cool, threads); done += g.len(); }
            let play = net.play(); let next = AtomicUsize::new(0); let sum = Mutex::new((0f64, 0f64));
            std::thread::scope(|s| { for _ in 0..threads { s.spawn(|| { let (mut a, mut b) = (0f64, 0f64); loop { let i = next.fetch_add(1000, Relaxed); if i >= test.len() { break; }
                for sm in &test[i..(i + 1000).min(test.len())] { let mut p = Pos::new(); p.top = sm.top; for c in 2..100u8 { p.set(c, if sm.hand >> c & 1 == 1 { HAND } else if sm.unseen >> c & 1 == 1 { UNSEEN } else { GONE }); }
                    let q = (sigmoid(play.eval(&p)[0]) as f64).clamp(1e-7, 1.0 - 1e-7); let y = sm.y[0] as f64; a -= y * q.ln() + (1.0 - y) * (1.0 - q).ln(); if y > 0.0 && y < 1.0 { b -= y * y.ln() + (1.0 - y) * (1.0 - y).ln(); } } }
                let mut l = sum.lock().unwrap(); l.0 += a; l.1 += b; }); } });
            let (a, b) = sum.into_inner().unwrap(); let n = test.len() as f64;
            println!("D {D} H1 {H1} epoch {epoch} learn {loss:.5} judged {:.5} (floor {:.5}, excess {:.5}) {:.1}m", a / n, b / n, (a - b) / n, t0.elapsed().as_secs_f32() / 60.0);
            net.save(&out);
        }
        return;
    }
    for round in 0..rounds {
        let f = round as f32 / rounds as f32;
        let alpha = (alpha0 * (1.0 - 2.5 * f)).max(alpha_end); let lambda = lam0 + (lam1 - lam0) * f;
        let cool = if f < 0.5 { 1.0 } else { final_lr.powf((f - 0.5) * 2.0) };
        let play = net.play(); let quick = std::sync::Arc::new(brain::quick::Quick::new(&play)); let t1 = Instant::now();
        let next = AtomicUsize::new(0); let all = Mutex::new((Vec::new(), 0usize, 0usize)); let base = master.next();
        std::thread::scope(|s| { for _ in 0..threads { let (next, all, play, quick) = (&next, &all, &play, quick.clone()); s.spawn(move || {
            let (mut rec, mut won, mut left) = (Vec::new(), 0, 0); let mut se = brain::search::Search::with(play, quick, alpha, 0);
            loop { let g = next.fetch_add(1, Relaxed); if g >= games { break; }
                let mut r = Rng::new(base.wrapping_add(g as u64 * 0x1234_5678_9abd)); let d = Deal::new(random_deck(&mut r));
                let l = if width > 0 { game_search(&mut se, d, eps, lambda, width, &mut r, &mut rec) } else { game(play, d, alpha, eps, lambda, &mut r, Some(&mut rec)) }; left += l; if l == 0 { won += 1; } }
            let mut a = all.lock().unwrap(); a.0.append(&mut rec); a.1 += won; a.2 += left;
        }); } });
        let (rec, won, left) = all.into_inner().unwrap(); let tg = t1.elapsed().as_secs_f32();
        if !save.is_empty() { write_samples(&format!("{save}/{}-{round:04}.pos", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs()), &rec); }
        buf.push_back(rec); while buf.len() > keep { buf.pop_front(); }
        // Learn from this round's positions and an equal share of the earlier rounds still kept.
        let data: Vec<Sample> = if keep > 1 { let n = buf.back().unwrap().len(); let mut v = buf.back().unwrap().clone(); for b in buf.iter().take(buf.len() - 1) { for _ in 0..(n as f32 * arg("reuse", 1.0f32) / keep as f32) as usize { v.push(b[master.below(b.len())]); } } v } else { buf.back().unwrap().clone() };
        let mut ord: Vec<u32> = (0..data.len() as u32).collect();
        for i in (1..ord.len()).rev() { let j = master.below(i + 1); ord.swap(i, j); }
        let t2 = Instant::now();
        let loss = learn(&mut net, &mut col, &mut adam, &data, &ord, lr0 * cool, lrr0 * cool, threads);
        println!("{round} won {:.2}% left {:.2} loss {loss:.4} play {tg:.0}s learn {:.0}s ({}k) alpha {alpha:.2} total {:.0}m", 100.0 * won as f32 / games as f32, left as f32 / games as f32, t2.elapsed().as_secs_f32(), data.len() / 1000, t0.elapsed().as_secs_f32() / 60.0);
        if round % arg("every", 10usize) == arg("every", 10usize) - 1 || round + 1 == rounds {
            net.save(&out);
            let play = net.play(); let next = AtomicUsize::new(0); let won = AtomicUsize::new(0); const N: usize = 10000;
            std::thread::scope(|s| { for _ in 0..threads { s.spawn(|| { let mut r = Rng::new(0); loop { let g = next.fetch_add(1, Relaxed); if g >= N { break; } if game(&play, Deal::new(engine_deck(600_000_000 + g as u32)), alpha_end, 0.0, 1.0, &mut r, None) == 0 { won.fetch_add(1, Relaxed); } } }); } });
            println!("  CHECK {round}: {:.2}% of {N} set-aside deals, no search", won.into_inner() as f32 * 100.0 / N as f32);
        }
    }
}
