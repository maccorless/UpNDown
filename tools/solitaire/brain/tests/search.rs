use brain::{game::*, net::*, quick::*, rng::*, search::*};
fn midgame(r: &mut Rng, plays: usize, hand: usize) -> Pos {
    loop {
        let d = random_deck(r); let mut p = Pos::new(); for i in 0..hand { p.draw(d[i]); }
        let mut at = hand; let mut mv = Vec::new(); let mut ok = true;
        for _ in 0..plays { p.moves(&mut mv); if mv.is_empty() { ok = false; break; }
            let &(i, k) = mv.iter().min_by_key(|&&(i, k)| (p.hand[i] as i32 - p.top[k] as i32).abs() + r.below(6) as i32).unwrap();
            p.play(i, k); if at < 98 { p.draw(d[at]); at += 1; } }
        p.moves(&mut mv); if ok && mv.len() > 1 { return p; }
    }
}
// The quick sums used while playing and searching give what a full evaluation gives.
#[test]
fn quick_equals_plain() {
    let net = Net::random(5).play(); let mut r = Rng::new(9);
    for n in 0..60 {
        let p = midgame(&mut r, 5 + n % 25, 7 + n % 2); let mut mv = Vec::new(); p.moves(&mut mv);
        let mut out = Vec::new(); net.moves(&p, &net.accs(&p), &mv, &mut out);
        for (m, l) in mv.iter().zip(&out) { let mut q = p.clone(); q.play(m.0, m.1); let e = net.eval(&q); for k in 0..HEADS { assert!((e[k] - l[k]).abs() < 1e-3, "{e:?} {l:?}"); } }
        let mut q = p.clone(); q.play(mv[0].0, mv[0].1);
        let mut s = Search::new(&net, 0.1, 0); s.look = Look { keep: 99, gap: 0.0, step: 99, ..Look::width(6) }; let fast = value(&s.expect_all(&q), 0.1);
        let root = Node::new(&s.q, &p); let mut o2 = Vec::new(); root.moves(&s.q, &mv, &mut o2);
        for (a, b) in out.iter().zip(&o2) { for k in 0..HEADS { assert!((a[k] - b[k]).abs() < 2e-2, "{a:?} {b:?}"); } }
        let mut sum = 0.0;
        for d in 2..100u8 { if q.up[d as usize] == UNSEEN { let mut z = q.clone(); z.draw(d); let mut m2 = Vec::new(); z.moves(&mut m2);
            sum += m2.iter().map(|&(i, k)| { let mut y = z.clone(); y.play(i, k); worth(&net.eval(&y), 0.1) }).fold(0f32, f32::max); } }
        let slow = sum / q.unseen as f32; assert!((fast - slow).abs() < 1e-3, "{fast} {slow}");
    }
}
// The game is its own mirror image: swap every card c for 101-c and the climbing piles for the falling ones.
#[test]
fn engine_deck_is_a_deck() { let mut d = engine_deck(7); d.sort(); assert!(d.iter().enumerate().all(|(i, c)| *c as usize == i + 2)); }
// The first cards of two decks as the game's own shuffleWith(buildDeck(..), seededRandom(seed)) deals them.
#[test]
fn seeds_mean_the_same_deal_as_in_the_engine() {
    assert_eq!(engine_deck(7)[..12], [10, 90, 34, 33, 75, 22, 40, 62, 57, 38, 19, 87]);
    assert_eq!(engine_deck(650_000_000)[..12], [25, 81, 68, 39, 20, 86, 49, 28, 23, 47, 72, 95]);
}
// Values carried from play to play and draw to draw are those worked out afresh.
#[test]
fn carried_sums_equal_fresh_ones() {
    let net = Net::random(5).play(); let mut r = Rng::new(21); let q = Quick::new(&net);
    for n in 0..40 {
        let p = midgame(&mut r, 5 + n % 25, 7 + n % 2); let mut a = Node::new(&q, &p); let mut mv = Vec::new();
        for _ in 0..2 { a.p.moves(&mut mv); if mv.is_empty() { break; } let (i, k) = mv[r.below(mv.len())]; a.play(&q, i, k);
            let u: Vec<u8> = (2..100u8).filter(|c| a.p.up[*c as usize] == UNSEEN).collect(); a.draw(&q, u[r.below(u.len())]); }
        let b = Node::new(&q, &a.p); let t = Node::new(&q, &p).toward(&q, &a.p); for k in 0..4 { assert!(t.pile[k].0 == b.pile[k].0); } for c in 2..100 { if a.p.up[c] != GONE { assert!(t.tab(&q, 0, c).0 == b.tab(&q, 0, c).0); } }
        for k in 0..4 { for i in 0..D { assert!(a.pile[k].0[i] == b.pile[k].0[i]); } }
        for c in 2..100 { if a.p.up[c] != GONE { for i in 0..D { assert!(a.tab(&q, 0, c).0[i] == b.tab(&q, 0, c).0[i]); assert!(a.tab(&q, 1, 101 - c).0[i] == b.tab(&q, 1, 101 - c).0[i]); } } }
    }
}
