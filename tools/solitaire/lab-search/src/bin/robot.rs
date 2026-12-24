//! The robot as a process: one JSON line in ({"tops":[..],"hand":[..],"drawCount":n,"unseen":[..]}), one out ({"card":v,"pile":id}).
//! It is given which cards are unseen, never their order, and has no other way to learn it.
use brain::{game::*, net::*, search::*};
use std::io::{BufRead, Write};
fn arg<T: std::str::FromStr>(name: &str, default: T) -> T {
    let a: Vec<String> = std::env::args().collect();
    a.iter().position(|x| x == &format!("--{name}")).and_then(|i| a.get(i + 1)).and_then(|v| v.parse().ok()).unwrap_or(default)
}
fn list(line: &str, key: &str) -> Vec<u8> {
    let at = line.find(&format!("\"{key}\"")).unwrap_or_else(|| panic!("no {key}")); let rest = &line[at..];
    let (a, b) = (rest.find('[').unwrap(), rest.find(']').unwrap());
    rest[a + 1..b].split(',').filter(|x| !x.trim().is_empty()).map(|x| x.trim().parse().unwrap()).collect()
}
fn main() {
    let net = Net::load(&arg("net", String::from("runs/best.net"))).play();
    let mut s = Search::new(&net, arg("alpha", 0.01f32), arg("exact", 2usize));
    s.look = Look::named(&arg("look", String::from("three")));
    let stdin = std::io::stdin(); let mut out = std::io::stdout();
    for line in stdin.lock().lines() {
        let line = line.unwrap(); if line.trim().is_empty() { continue; }
        let (tops, hand, unseen) = (list(&line, "tops"), list(&line, "hand"), list(&line, "unseen"));
        let mut p = Pos::new(); p.up = [GONE; 112]; p.down = [GONE; 112]; p.top = tops.try_into().unwrap();
        for &c in &unseen { p.set(c, UNSEEN); } p.unseen = unseen.len();
        for &c in &hand { p.set(c, HAND); p.hand[p.nh] = c; p.nh += 1; }
        let v = s.rank(&p); let (i, k) = v[0].0;
        writeln!(out, "{{\"card\":{},\"pile\":{},\"value\":{:.5}}}", p.hand[i], k, v[0].1).unwrap(); out.flush().unwrap();
    }
}
