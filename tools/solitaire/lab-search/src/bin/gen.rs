//! How fast training games are made: gen NET WIDTH GAMES
use brain::{net::*, rng::*, search::*, selfplay::*};
fn main() {
    let a: Vec<String> = std::env::args().collect(); let net = Net::load(&a[1]).play(); let (w, n): (usize, usize) = (a[2].parse().unwrap(), a[3].parse().unwrap());
    let mut se = Search::new(&net, 0.01, 0); let mut rec = Vec::new(); let (c, u) = (brain::cost::cpu(), brain::cost::used()); let mut won = 0;
    for g in 0..n { let mut r = Rng::new(g as u64); let d = Deal::new(random_deck(&mut r)); won += (game_search(&mut se, d, 0.05, 0.3, w, &mut r, &mut rec) == 0) as usize; }
    let v = brain::cost::used(); println!("width {w}: won {won}/{n}, {:.2} ms cpu, {:.1}M ins, {:.1}M cycles a game", (brain::cost::cpu() - c) * 1e3 / n as f64, (v.0 - u.0) as f64 / 1e6 / n as f64, (v.1 - u.1) as f64 / 1e6 / n as f64);
}
