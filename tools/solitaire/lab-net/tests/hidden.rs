//! The hard rule: nothing a person could not know may reach a decision or a training input.
use brain::{net::*, rng::*, search::*, selfplay::*, game::*};
// Two deals that agree for the first `same` cards and differ in order after that. Until the first different card is turned over, the
// player must make the same plays and write down the same training positions. Reading ahead anywhere would split them earlier.
#[test]
fn training_never_sees_the_order_of_the_draw_pile() {
    let net = Net::random(3).play(); let mut r = Rng::new(4);
    for n in 0..30usize {
        let same = 7 + (n * 3) % 60; let a = random_deck(&mut r); let mut b = a;
        for i in (same + 1..98).rev() { let j = same + r.below(i - same + 1); b.swap(i, j); }
        if a[same] == b[same] { b.swap(same, 97); }
        for width in [0usize, 3] {
            let run = |d: [u8; 98]| { let mut rec = Vec::new(); let mut q = Rng::new(n as u64);
                if width == 0 { game(&net, Deal::new(d), 0.1, 0.1, 0.5, &mut q, Some(&mut rec)); } else { let mut se = Search::new(&net, 0.1, 0); game_search(&mut se, Deal::new(d), 0.1, 0.5, width, &mut q, &mut rec); }
                rec.reverse(); rec };
            let (x, y) = (run(a), run(b));
            // After k plays, 7 + k - 1 cards had been turned over when the k-th play was chosen.
            let known = (same - 7 + 1).min(x.len()).min(y.len());
            for k in 0..known { assert_eq!((x[k].hand, x[k].unseen, x[k].top), (y[k].hand, y[k].unseen, y[k].top), "deal {n} play {k}"); }
        }
    }
}
// The same for the deep search: what it plays may depend only on the cards already turned over.
#[test]
fn search_never_sees_the_order_of_the_draw_pile() {
    let net = Net::random(3).play(); let mut r = Rng::new(8);
    let l = Level { plays: 3, near: 0.0, draws: 5, replies: 2, gap: 0.0, sure: 2.0, further: 2, close: 0.5 };
    let mut s = Search::new(&net, 0.1, 2); s.look = Look { levels: [l, Level { plays: 2, draws: 2, replies: 1, ..l }, OFF], ..Look::width(4) };
    for n in 0..6usize {
        let same = 7 + n * 5; let a = random_deck(&mut r); let mut b = a;
        for i in (same + 1..98).rev() { let j = same + r.below(i - same + 1); b.swap(i, j); }
        if a[same] == b[same] { b.swap(same, 97); }
        let mut run = |d: [u8; 98]| { let mut d = Deal::new(d); let mut p = Pos::new(); let mut o = Vec::new(); for _ in 0..7 { p.draw(d.next().unwrap()); }
            while o.len() < same - 6 { let Some(&((i, k), _)) = s.rank(&p).first() else { break }; o.push((p.hand[i], k)); p.play(i, k); if let Some(c) = d.next() { p.draw(c); } } o };
        assert_eq!(run(a), run(b), "deal {n}");
    }
}
// Any shape: the sums changed play by play give what a full evaluation gives.
#[test]
fn moves_equal_eval() {
    let mut n = Net::random(3); let mut r = Rng::new(4); for x in n.rows.iter_mut() { *x = (r.unit() - 0.5) * 0.1; } let net = n.play(); let (mut mv, mut out) = (Vec::new(), Vec::new());
    for _ in 0..20 { let mut d = Deal::new(random_deck(&mut r)); let mut p = Pos::new(); for _ in 0..7 { p.draw(d.next().unwrap()); }
        loop { p.moves(&mut mv); if mv.is_empty() { break; } net.moves(&p, &net.accs(&p), &mv, &mut out);
            for (m, l) in mv.iter().zip(&out) { let mut q = p.clone(); q.play(m.0, m.1); let e = net.eval(&q); for k in 0..HEADS { assert!((e[k] - l[k]).abs() < 2e-3, "{e:?} {l:?}"); } }
            let (i, k) = mv.iter().copied().min_by_key(|&(i, k)| (p.hand[i] as i32 - p.top[k] as i32).abs()).unwrap(); p.play(i, k); if let Some(c) = d.next() { p.draw(c); } if p.nh == 0 { break; } } }
}
