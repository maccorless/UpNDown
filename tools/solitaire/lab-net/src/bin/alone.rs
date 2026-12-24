//! The network alone, for any shape it was built with (plain sums, not quick.rs): games won on set-aside deals.
use brain::{net::*, rng::*, selfplay::game};
include!("../args.rs"); use brain::search::*;
fn main() {
    let _ = look; let net = Net::load(&arg("net", String::new())).play(); let (n, first) = (arg("deals", 20000u32), arg("first", 100000u32)); let mut r = Rng::new(0); let c = brain::cost::cpu();
    let l: Vec<usize> = (0..n).map(|g| game(&net, Deal::new(engine_deck(650_000_000 + first + g)), 0.01, 0.0, 1.0, &mut r, None)).collect(); let w = l.iter().filter(|x| **x == 0).count(); let p = w as f64 / n as f64;
    let f = arg("save", String::new()); if !f.is_empty() { std::fs::write(f, l.iter().enumerate().map(|(i, x)| format!("{} {x}\n", first as usize + i)).collect::<String>()).unwrap(); }
    println!("alone {w}/{n} = {:.2}% (+-{:.2}), {:.5} cpu s/game", p * 100.0, 196.0 * (p * (1.0 - p) / n as f64).sqrt(), (brain::cost::cpu() - c) / n as f64);
}
