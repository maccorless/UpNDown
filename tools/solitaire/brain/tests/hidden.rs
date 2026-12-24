//! The hard rule: nothing a person could not know may reach a decision or a training input.
use brain::{net::*, rng::*, search::*, selfplay::*, game::*};
// Two deals that agree for the first `same` cards and differ in order after that. Until the first different card is turned over, the
// player must make the same plays and write down the same training positions. Reading ahead anywhere would split them earlier.
#[test]
fn training_never_sees_the_order_of_the_draw_pile() {
    for hand in [7usize, 8] { let mut net = Net::random(3); net.hand = hand; let net = net.play(); let mut r = Rng::new(4);
    for n in 0..30usize {
        let same = hand + (n * 3) % 60; let a = random_deck(&mut r); let mut b = a;
        for i in (same + 1..98).rev() { let j = same + r.below(i - same + 1); b.swap(i, j); }
        if a[same] == b[same] { b.swap(same, 97); }
        for width in [0usize, 3] {
            let run = |d: [u8; 98]| { let mut rec = Vec::new(); let mut q = Rng::new(n as u64);
                if width == 0 { game(&net, Deal::new(d), 0.1, 0.1, 0.5, &mut q, Some(&mut rec)); } else { let mut se = Search::new(&net, 0.1, 0); game_search(&mut se, Deal::new(d), 0.1, 0.5, width, &mut q, &mut rec); }
                rec.reverse(); rec };
            let (x, y) = (run(a), run(b));
            // After k plays, hand + k - 1 cards had been turned over when the k-th play was chosen.
            let known = (same - hand + 1).min(x.len()).min(y.len());
            for k in 0..known { assert_eq!((x[k].hand, x[k].unseen, x[k].top), (y[k].hand, y[k].unseen, y[k].top), "hand {hand} deal {n} play {k}"); }
        }
    }
    }
}
// The same for the deep search: what it plays may depend only on the cards already turned over.
#[test]
fn search_never_sees_the_order_of_the_draw_pile() {
    for hand in [7usize, 8] { let mut net = Net::random(3); net.hand = hand; let net = net.play(); let mut r = Rng::new(8);
    let l = Level { plays: 3, near: 0.0, draws: 5, replies: 2, gap: 0.0, sure: 2.0, further: 2, close: 0.5, inner: 5 };
    let mut s = Search::new(&net, 0.1, 2); s.look = Look { levels: [l, Level { plays: 2, draws: 2, replies: 1, ..l }, OFF, OFF, OFF, OFF, OFF, OFF], ..Look::width(4) };
    for n in 0..6usize {
        let same = hand + n * 5; let a = random_deck(&mut r); let mut b = a;
        for i in (same + 1..98).rev() { let j = same + r.below(i - same + 1); b.swap(i, j); }
        if a[same] == b[same] { b.swap(same, 97); }
        let mut run = |d: [u8; 98]| { let mut d = Deal::new(d); let mut p = Pos::deal(&mut d, hand); let mut o = Vec::new();
            while o.len() < same - hand + 1 { let Some(&((i, k), _)) = s.rank(&p).first() else { break }; o.push((p.hand[i], k)); p.play(i, k); if let Some(c) = d.next() { p.draw(c); } } o };
        assert_eq!(run(a), run(b), "hand {hand} deal {n}");
    }
    }
}
// A network plays the hand it was made for, and its file says which: networks from before there was a choice are for 7.
#[test]
fn the_file_says_which_hand() {
    let f = std::env::temp_dir().join(format!("hand-{}.net", std::process::id())); let f = f.to_str().unwrap();
    for hand in [7usize, 8] { let mut n = Net::random(3); n.hand = hand; n.save(f); let m = Net::load(f); assert_eq!((m.hand, m.play().hand), (hand, hand)); assert_eq!(std::fs::read(f).unwrap()[12..16], (if hand == 7 { 8u32 } else { 8 + (8 << 16) }).to_le_bytes());
        let net = m.play(); let mut rec = Vec::new(); game(&net, Deal::new(engine_deck(1)), 0.1, 0.0, 0.5, &mut Rng::new(1), Some(&mut rec));
        assert!(rec.iter().any(|x| x.unseen != 0)); for x in rec { if x.unseen != 0 { assert_eq!(x.hand.count_ones() as usize, hand - 1); } } }
    std::fs::remove_file(f).unwrap();
}
