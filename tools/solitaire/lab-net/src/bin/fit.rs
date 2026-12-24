//! Learns from data on disk: positions (.pos, what came of them) and groups (.grp, all the plays of a position with their values).
//! Every run sees the same amount of data in the same order, so two designs can be compared. Ends with games played.
use brain::{game::*, groups::*, net::*, rng::*, selfplay::{game as alone, Sample}};
use std::sync::{atomic::{AtomicUsize, Ordering::Relaxed}, Mutex};
use std::time::Instant;
fn arg<T: std::str::FromStr>(name: &str, default: T) -> T { let a: Vec<String> = std::env::args().collect(); a.iter().position(|x| x == &format!("--{name}")).and_then(|i| a.get(i + 1)).and_then(|v| v.parse().ok()).unwrap_or(default) }
struct Shared(*mut f32);
unsafe impl Sync for Shared {}
impl Shared { fn p(&self) -> *mut f32 { self.0 } }
#[derive(Clone, Copy, Debug)] struct Rate { lr: f32, rows: f32, value: f32, rank: f32, beta: f32 }
struct Adam { m: Vec<Dense>, v: Vec<Dense>, t: i32 }
/// A pile's sum and the rows in it: a base's, plus or minus a few.
struct Tables<'a> { rows: &'a Shared, rel: &'a Shared, col: &'a Shared, lr: f32 }
type Row = (u32, u32, f32);
impl Tables<'_> {
    #[inline(always)] fn add(&self, a: &mut Acc, r: &[Row]) { for &(x, y, s) in r { unsafe { let (x, y) = (self.rows.p().add(x as usize * D), self.rel.p().add(y as usize * D)); for i in 0..D { a[i] += s * (*x.add(i) + *y.add(i)); } } } }
    /// Takes one step on every row for the gradient of a sum.
    #[inline(always)] fn step(&self, g: &Acc, r: &[Row], watch: bool) {
        let mut st = [0f32; D]; unsafe { for i in 0..D { let c = self.col.p().add(i); if watch { *c = *c * 0.99999 + 0.00001 * g[i] * g[i]; } st[i] = self.lr * g[i] / ((*c).sqrt() + 1e-8); } }
        for &(x, y, s) in r { unsafe { let (x, y) = (self.rows.p().add(x as usize * D), self.rel.p().add(y as usize * D)); for i in 0..D { *x.add(i) -= s * st[i]; *y.add(i) -= 0.1 * s * st[i]; } } }
    }
}
fn full(v: &[u8; 112], t: usize, out: &mut Vec<Row>) {
    out.clear(); out.push(((t * PER_TOP + PER_TOP - 1) as u32, (REL - 1) as u32, 1.0));
    for c in 2..100usize { if v[c] != 0 { let k = code(v[c], v[c + 10]); out.push((row(t, c, k) as u32, rel_of(t, c, k) as u32, 1.0)); } }
}
/// Rows that change in the sum of top t when view-card c leaves the game.
fn gone(v: &[u8; 112], t: usize, c: usize, out: &mut Vec<Row>) {
    out.clear(); let mut p = |c: usize, k: usize, s: f32| out.push((row(t, c, k) as u32, rel_of(t, c, k) as u32, s));
    p(c, code(v[c], v[c + 10]), -1.0); if c >= 12 && v[c - 10] != 0 { p(c - 10, code(v[c - 10], v[c]), -1.0); p(c - 10, code(v[c - 10], 0), 1.0); }
}
struct Pass { x: [f32; 4 * D], h: [f32; H1], e: [f32; H2], l: [f32; HEADS] }
fn forward(w: &Dense, a: [&Acc; 4]) -> Pass {
    let mut p = Pass { x: [0.; 4 * D], h: [0.; H1], e: [0.; H2], l: [0.; HEADS] };
    for k in 0..4 { for i in 0..D { p.x[k * D + i] = a[k][i].max(0.0); } }
    for q in 0..H1 { p.h[q] = (dot(&w.w1[q * 4 * D..(q + 1) * 4 * D], &p.x) + w.b1[q]).max(0.0); }
    for q in 0..H2 { p.e[q] = (dot(&w.w2[q * H1..(q + 1) * H1], &p.h) + w.b2[q]).max(0.0); }
    for q in 0..HEADS { p.l[q] = dot(&w.w3[q * H2..(q + 1) * H2], &p.e) + w.b3[q]; } p
}
fn backward(w: &Dense, g: &mut Dense, p: &Pass, dl: &[f32; HEADS]) -> [Acc; 4] {
    let (mut dh, mut de, mut dx) = ([0f32; H1], [0f32; H2], [0f32; 4 * D]);
    for q in 0..HEADS { let d = dl[q]; g.b3[q] += d; for i in 0..H2 { g.w3[q * H2 + i] += d * p.e[i]; de[i] += d * w.w3[q * H2 + i]; } }
    for q in 0..H2 { if p.e[q] > 0.0 { let d = de[q]; g.b2[q] += d; for i in 0..H1 { g.w2[q * H1 + i] += d * p.h[i]; dh[i] += d * w.w2[q * H1 + i]; } } }
    for q in 0..H1 { if p.h[q] > 0.0 { let d = dh[q]; g.b1[q] += d; for i in 0..4 * D { g.w1[q * 4 * D + i] += d * p.x[i]; dx[i] += d * w.w1[q * 4 * D + i]; } } }
    std::array::from_fn(|k| std::array::from_fn(|i| if p.x[k * D + i] > 0.0 { dx[k * D + i] } else { 0.0 }))
}
fn bce(y: f32, l: f32) -> f64 { let p = (sigmoid(l) as f64).clamp(1e-7, 1.0 - 1e-7); let y = y as f64; -(y * p.ln() + (1.0 - y) * (1.0 - p).ln()) }
const HELP: f32 = 0.2;

fn one(t: &Tables, w: &[Dense], g: &mut [Dense], sm: &Sample, flip: usize) -> f64 {
    let p = sample_pos(sm); let o = order(&p.top); let b = stage(p.left());
    let mut idx: [Vec<Row>; 4] = Default::default(); let mut a = [[0f32; D]; 4];
    for k in 0..4 { let q = o[k ^ flip]; full(p.view(q >= 2), seen_top(p.top[q], q), &mut idx[k]); t.add(&mut a[k], &idx[k]); }
    let f = forward(&w[b], [&a[0], &a[1], &a[2], &a[3]]);
    let dl = std::array::from_fn(|q| (sigmoid(f.l[q]) - sm.y[q]) * if q == 0 { 1.0 } else { HELP });
    let da = backward(&w[b], &mut g[b], &f, &dl); for k in 0..4 { t.step(&da[k], &idx[k], true); }
    bce(sm.y[0], f.l[0])
}
/// A whole position at once: the plays share most of their sums. Returns (loss on the values, loss on the choice).
fn many(t: &Tables, w: &[Dense], g: &mut [Dense], gr: &Group, flip: usize, rt: &Rate) -> (f64, f64) {
    let p = pos_of(gr.hand, gr.unseen, gr.top); let n = gr.n as usize; let b = stage(p.left() - 1);
    let mut base: [Vec<Row>; 4] = Default::default(); let mut a = [[0f32; D]; 4]; let mut ga = [[0f32; D]; 4];
    for k in 0..4 { full(p.view(k >= 2), seen_top(p.top[k], k), &mut base[k]); t.add(&mut a[k], &base[k]); }
    // Sums by card: the piles it was not played on, and the pile it was, for each kind.
    struct Card { c: u8, less: [Acc; 4], ch: [Vec<Row>; 4], dl: [Acc; 4], fresh: [Option<(Acc, Vec<Row>, Acc)>; 2] }
    let mut cards: Vec<Card> = Vec::with_capacity(n); let mut at = [0usize; N];
    for j in 0..n { let c = gr.card[j]; let i = cards.iter().position(|x| x.c == c).unwrap_or_else(|| {
            let mut x = Card { c, less: a, ch: Default::default(), dl: [[0.; D]; 4], fresh: [None, None] };
            for k in 0..4 { gone(p.view(k >= 2), seen_top(p.top[k], k), if k >= 2 { 101 - c } else { c } as usize, &mut x.ch[k]); t.add(&mut x.less[k], &x.ch[k]); }
            cards.push(x); cards.len() - 1 });
        at[j] = i; let s = (gr.pile[j] >= 2) as usize;
        if cards[i].fresh[s].is_none() { let v = if s == 1 { 101 - c } else { c } as usize; let (mut r, mut r2) = (Vec::with_capacity(100), Vec::new()); full(p.view(s == 1), v, &mut r); gone(p.view(s == 1), v, v, &mut r2); r.append(&mut r2); let mut f = [0f32; D]; t.add(&mut f, &r); cards[i].fresh[s] = Some((f, r, [0.; D])); }
    }
    let mut ps: Vec<(Pass, [usize; 4])> = Vec::with_capacity(n);
    for j in 0..n { let k = gr.pile[j] as usize; let x = &cards[at[j]]; let mut top = p.top; top[k] = x.c; let o = order(&top); let o = std::array::from_fn(|s| o[s ^ flip]);
        let f = &x.fresh[k / 2].as_ref().unwrap().0; ps.push((forward(&w[b], std::array::from_fn(|s| if o[s] == k { f } else { &x.less[o[s]] })), o)); }
    // The choice: chances raised to the power beta and made to add up to one, against the same from the values.
    let lp: [f32; N] = std::array::from_fn(|j| if j < n { rt.beta * -(1.0 + (-ps[j].0.l[0]).exp()).ln() } else { f32::NEG_INFINITY });
    let lt: [f32; N] = std::array::from_fn(|j| if j < n { rt.beta * unpack(gr.e[j][0]).max(1e-6).ln() } else { f32::NEG_INFINITY });
    let soft = |l: &[f32; N]| { let m = l.iter().cloned().fold(f32::NEG_INFINITY, f32::max); let e = l.map(|x| (x - m).exp()); let s: f32 = e.iter().sum(); e.map(|x| x / s) };
    let (sp, st) = (soft(&lp), soft(&lt)); let weight = rt.rank * unpack(gr.e[0][0]); let (mut va, mut ra) = (0f64, 0f64);
    for j in 0..n {
        let f = &ps[j].0; let picked = j == gr.pick as usize; let y: [f32; HEADS] = if picked { gr.y.map(unpack) } else { gr.e[j].map(unpack) }; let wv = if picked { 1.0 } else { rt.value };
        let mut dl: [f32; HEADS] = std::array::from_fn(|q| wv * (sigmoid(f.l[q]) - y[q]) * if q == 0 { 1.0 } else { HELP });
        dl[0] += weight * rt.beta * (sp[j] - st[j]) * (1.0 - sigmoid(f.l[0]));
        if picked { va += bce(y[0], f.l[0]); } if st[j] > 0.0 { ra += (weight * st[j]) as f64 * ((st[j] + 1e-12).ln() - (sp[j] + 1e-12).ln()) as f64; }
        let da = backward(&w[b], &mut g[b], f, &dl); let k = gr.pile[j] as usize; let x = &mut cards[at[j]];
        for s in 0..4 { let q = ps[j].1[s]; let to = if q == k { &mut x.fresh[k / 2].as_mut().unwrap().2 } else { &mut x.dl[q] }; for i in 0..D { to[i] += da[s][i]; } }
    }
    for x in &cards { for k in 0..4 { t.step(&x.dl[k], &x.ch[k], false); for i in 0..D { ga[k][i] += x.dl[k][i]; } } for f in x.fresh.iter().flatten() { t.step(&f.2, &f.1, true); } }
    for k in 0..4 { t.step(&ga[k], &base[k], true); }
    (va, ra)
}

fn learn(net: &mut Net, col: &mut Vec<f32>, adam: &mut Adam, pos: &[Sample], grp: &[Group], seed: u64, rt: Rate, threads: usize) -> (f64, f64, f64) {
    const P: usize = 128; const G: usize = 32;
    let mut r = Rng::new(seed); let mut order_: Vec<(bool, usize)> = (0..pos.len() / P).map(|i| (false, i)).chain((0..grp.len() / G).map(|i| (true, i))).collect();
    for i in (1..order_.len()).rev() { let j = r.below(i + 1); order_.swap(i, j); }
    let mix = |n: usize, r: &mut Rng| { let mut o: Vec<u32> = (0..n as u32).collect(); for i in (1..n).rev() { let j = r.below(i + 1); o.swap(i, j); } o }; let (op, og) = (mix(pos.len(), &mut r), mix(grp.len(), &mut r));
    let (rows, rel, colp) = (Shared(net.rows.as_mut_ptr()), Shared(net.rel.as_mut_ptr()), Shared(col.as_mut_ptr()));
    let dense = Mutex::new((net.dense.clone(), adam)); let next = AtomicUsize::new(0); let sum = Mutex::new((0f64, 0f64, 0f64));
    std::thread::scope(|s| { for th in 0..threads { let (rows, rel, colp, dense, next, sum, order_, op, og) = (&rows, &rel, &colp, &dense, &next, &sum, &order_, &op, &og); s.spawn(move || {
        let mut rng = Rng::new(seed ^ (th as u64 * 7919 + 1)); let t = Tables { rows, rel, col: colp, lr: rt.rows }; let mut tot = (0f64, 0f64, 0f64); let mut g = vec![Dense::zeros(); NB];
        loop { let at = next.fetch_add(1, Relaxed); if at >= order_.len() { break; } let w = dense.lock().unwrap().0.clone(); let (kind, i) = order_[at];
            if kind { for &j in &og[i * G..(i + 1) * G] { let (a, b) = many(&t, &w, &mut g, &grp[j as usize], (rng.next() & 2) as usize, &rt); tot.1 += a; tot.2 += b; } }
            else { for &j in &op[i * P..(i + 1) * P] { tot.0 += one(&t, &w, &mut g, &pos[j as usize], (rng.next() & 2) as usize); } }
            let mut lock = dense.lock().unwrap(); let (dn, ad) = &mut *lock; ad.t += 1; let (c1, c2) = (1.0 - 0.9f32.powi(ad.t.min(10000)), 1.0 - 0.999f32.powi(ad.t.min(100000)));
            let Adam { m, v, .. } = &mut **ad;
            for z in 0..NB { for (((w, g), m), v) in dn[z].parts_mut().into_iter().zip(g[z].parts_mut()).zip(m[z].parts_mut()).zip(v[z].parts_mut()) {
                for i in 0..w.len() { let gr = g[i] / P as f32; g[i] = 0.0; m[i] = 0.9 * m[i] + 0.1 * gr; v[i] = 0.999 * v[i] + 0.001 * gr * gr; w[i] -= rt.lr * (m[i] / c1) / ((v[i] / c2).sqrt() + 1e-8); } } }
        }
        let mut l = sum.lock().unwrap(); l.0 += tot.0; l.1 += tot.1; l.2 += tot.2; }); } });
    net.dense = dense.into_inner().unwrap().0; let l = *sum.lock().unwrap(); (l.0 / pos.len().max(1) as f64, l.1 / grp.len().max(1) as f64, l.2 / grp.len().max(1) as f64)
}
/// (loss on set-aside positions, loss on set-aside plays, chance given away by choosing with the network, games won of n)
fn judge(net: &Net, pos: &[Sample], grp: &[Group], n: usize, threads: usize) -> (f64, f64, f64, f64) {
    let play = net.play(); let next = AtomicUsize::new(0); let sum = Mutex::new([0f64; 4]); let c = 500; let (a, b) = (pos.len() / c, grp.len() / c);
    std::thread::scope(|s| { for _ in 0..threads { s.spawn(|| { let mut t = [0f64; 4]; let mut r = Rng::new(0); loop { let i = next.fetch_add(1, Relaxed);
        if i < a { for sm in &pos[i * c..(i + 1) * c] { t[0] += bce(sm.y[0], play.eval(&sample_pos(sm))[0]); } }
        else if i < a + b { let i = i - a; for g in &grp[i * c..(i + 1) * c] { let p = pos_of(g.hand, g.unseen, g.top); let mut best = (-1f32, 0usize); for j in 0..g.n as usize { let mut q = p.clone(); let h = (0..q.nh).find(|&h| q.hand[h] == g.card[j]).unwrap(); q.play(h, g.pile[j] as usize); let l = play.eval(&q); let y = unpack(g.e[j][0]);
                t[1] += (bce(y, l[0]) - bce(y, (y.clamp(1e-7, 1.0 - 1e-6) / (1.0 - y.clamp(1e-7, 1.0 - 1e-6))).ln())) / g.n as f64; let v = brain::search::worth(&l, 0.01); if v > best.0 { best = (v, j); } } let top = g.e[..g.n as usize].iter().map(|e| unpack(e[0])).fold(0f32, f32::max); t[2] += (top - unpack(g.e[best.1][0])) as f64; } }
        else if i < a + b + n / 10 { let i = i - a - b; for d in i * 10..(i + 1) * 10 { t[3] += (alone(&play, Deal::new(engine_deck(650_100_000 + d as u32)), 0.01, 0.0, 1.0, &mut r, None) == 0) as u8 as f64; } } else { break; } }
        let mut l = sum.lock().unwrap(); for k in 0..4 { l[k] += t[k]; } }); } });
    let t = sum.into_inner().unwrap(); (t[0] / (a * c).max(1) as f64, t[1] / (b * c).max(1) as f64, t[2] / (b * c).max(1) as f64, t[3] / n as f64)
}
fn list(d: &str, ext: &str) -> Vec<String> { if d.is_empty() { return vec![]; } let mut v: Vec<_> = std::fs::read_dir(d).unwrap().map(|e| e.unwrap().path().to_string_lossy().to_string()).filter(|f| f.ends_with(ext)).collect(); v.sort(); v }
fn main() {
    let threads = arg("threads", 3usize); let from: String = arg("from", String::new()); let out: String = arg("out", "runs/f.net".into());
    let mut net = if from.is_empty() { Net::random(1) } else { Net::load(&from) };
    let (mut pf, mut gf) = (list(&arg("pos", String::from("../brain/runs/pos")), ".pos"), list(&arg("grp", String::from("runs/grp")), ".grp"));
    // Set aside, never learned from: the first file of each kind that `--test-pos` and `--test-grp` name.
    let tp: Vec<Sample> = read(&pf.remove(pf.iter().position(|f| f.ends_with(&arg("test-pos", String::from("0079.pos")))).unwrap())); let tg: Vec<Group> = read(&gf.remove(gf.iter().position(|f| f.ends_with(&arg("test-grp", String::from("001-0000.grp")))).unwrap()));
    let tp = &tp[..tp.len().min(300_000)]; let tg = &tg[..tg.len().min(150_000)];
    pf.retain(|f| f.as_str() > arg("pos-after", String::new()).as_str());
    let (np, ng, chunks) = (arg("np", 1usize), arg("ng", 1usize), arg("chunks", 40usize)); let mut r = Rng::new(arg("seed", 5u64));
    for v in [&mut pf, &mut gf] { for i in (1..v.len()).rev() { let j = r.below(i + 1); v.swap(i, j); } }
    let rt = Rate { lr: arg("lr", 5e-4), rows: arg("lr-rows", 1e-3), value: arg("value", 0.3), rank: arg("rank", 1.0), beta: arg("beta", 4.0) };
    let mut col = vec![1e-4f32; D]; let mut adam = Adam { m: vec![Dense::zeros(); NB], v: vec![Dense::zeros(); NB], t: 0 };
    let (end, warm, n) = (arg("lr-end", 0.03f32), arg("flat", 0.3f32), arg("deals", 20000usize)); let t0 = Instant::now(); let mut spent = 0f32;
    let show = |c: usize, l: (f64, f64, f64), net: &Net, n: usize, m: f32| { let j = judge(net, tp, tg, n.max(10), threads); println!("{c} learn {:.4} {:.4} {:.4} | pos {:.5} plays {:.5} lost {:.3}e-3 won {:.2}% | {m:.1}m", l.0, l.1, l.2, j.0, j.1, j.2 * 1e3, j.3 * 100.0); };
    println!("NB {NB} pos {} grp {} {rt:?}", pf.len(), gf.len()); show(0, (0., 0., 0.), &net, n, 0.0);
    for c in 0..chunks {
        let f = c as f32 / chunks as f32; let cool = if f < warm { 1.0 } else { end.powf((f - warm) / (1.0 - warm)) }; let mut x = rt; x.lr *= cool; x.rows *= cool;
        let pos: Vec<Sample> = (0..np).flat_map(|i| read::<Sample>(&pf[(c * np + i) % pf.len()])).collect(); let grp: Vec<Group> = (0..ng).flat_map(|i| read::<Group>(&gf[(c * ng + i) % gf.len()])).collect();
        let t = Instant::now(); let l = learn(&mut net, &mut col, &mut adam, &pos, &grp, c as u64 * 31 + 7, x, threads); spent += t.elapsed().as_secs_f32() / 60.0;
        let last = c + 1 == chunks; if last || (c + 1) % arg("every", 10usize) == 0 { net.save(&out); show(c + 1, l, &net, n, spent); }
    }
    println!("total {:.1}m", t0.elapsed().as_secs_f32() / 60.0);
}
