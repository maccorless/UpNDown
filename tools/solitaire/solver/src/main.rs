mod deal;
mod format;
mod search;

use deal::deal;
use format::{Header, Record, Status};
use search::{brute_force, Outcome, Solver};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Instant;

const FIRST_SEED: u32 = 1_000_000_000;

struct Args(BTreeMap<String, String>);
impl Args {
    fn get<T: std::str::FromStr>(&self, key: &str, default: T) -> T {
        match self.0.get(key) {
            None => default,
            Some(v) => v.parse().unwrap_or_else(|_| fail(&format!("bad value for --{key}: {v}"))),
        }
    }
    fn widths(&self) -> Vec<usize> {
        let text: String = self.get("widths", "16,64,256,2048,16384,100000".to_string());
        text.split(',').map(|w| w.parse().unwrap_or_else(|_| fail("bad --widths"))).collect()
    }
}

fn fail(message: &str) -> ! {
    eprintln!("{message}");
    std::process::exit(2)
}

/// Tries each width in turn. A pass that was never truncated settles the deal either way.
fn decide(solver: &mut Solver, seed: u32, hand: usize, max: u8, widths: &[usize], cap: usize) -> (Record, usize) {
    let deck = deal(seed, max);
    for (i, &w) in widths.iter().enumerate() {
        match solver.solve(&deck, hand, max, w, cap.max(w * 4)) {
            Outcome::Won(line) => return (Record { seed, status: Status::Won, line }, i),
            Outcome::Unwinnable => return (Record { seed, status: Status::Unwinnable, line: vec![] }, i),
            Outcome::Truncated => {}
        }
    }
    (Record { seed, status: Status::Undecided, line: vec![] }, widths.len())
}

fn main() {
    let mut argv = std::env::args().skip(1);
    let command = argv.next().unwrap_or_default();
    let mut map = BTreeMap::new();
    let mut files = Vec::new();
    while let Some(a) = argv.next() {
        match a.strip_prefix("--") {
            Some(k) => {
                map.insert(k.to_string(), argv.next().unwrap_or_else(|| fail("missing value")));
            }
            None => files.push(PathBuf::from(a)),
        }
    }
    let args = Args(map);
    let hand: usize = args.get("hand", 7);
    let max: u8 = args.get("max", 99);
    let first: u32 = args.get("first", FIRST_SEED);
    let count: u32 = args.get("count", 1000);
    let threads: usize = args.get("threads", 2);
    let cap: usize = args.get("cap", 1_000_000);
    if !(12..=99).contains(&max) || hand == 0 || hand > 60 {
        fail("--max must be 12 to 99 and --hand 1 to 60");
    }
    let widths = args.widths();
    let make = || {
        let mut s = Solver::new();
        let w = &mut s.weights;
        w.room = args.get("room", w.room);
        w.stuck = args.get("stuck", w.stuck);
        w.pairs = args.get("pairs", w.pairs);
        w.gap = args.get("gap", w.gap);
        w.cash = args.get("cash", w.cash);
        w.cashhand = args.get("cashhand", w.cashhand);
        w.least = args.get("least", w.least);
        w.hroom = args.get("hroom", w.hroom);
        w.soon = args.get("soon", w.soon);
        w.jumpsoon = args.get("jumpsoon", w.jumpsoon);
        s
    };
    match command.as_str() {
        // Decks as text, for the comparison with the engine.
        "deck" => (first..first + count).for_each(|s| {
            let d: Vec<String> = deal(s, max).iter().map(|c| c.to_string()).collect();
            println!("{s} {}", d.join(" "));
        }),
        // Counts only: samples and tuning.
        "sample" => {
            let next = AtomicU64::new(0);
            let total = Mutex::new((vec![0u32; widths.len() + 1], 0u32, 0u32, Vec::new(), 0u64, 0usize));
            let started = Instant::now();
            std::thread::scope(|scope| {
                for _ in 0..threads {
                    scope.spawn(|| {
                        let mut solver = make();
                        loop {
                            let i = next.fetch_add(1, Ordering::Relaxed);
                            if i >= count as u64 {
                                break;
                            }
                            let (r, stage) = decide(&mut solver, first + i as u32, hand, max, &widths, cap);
                            let mut t = total.lock().unwrap();
                            t.0[stage] += 1;
                            match r.status {
                                Status::Won => t.1 += 1,
                                Status::Unwinnable => t.2 += 1,
                                Status::Undecided => t.3.push(r.seed),
                            }
                            if args.get("list", 0) == 1 {
                                println!("{} {:?}", r.seed, r.status);
                            }
                        }
                        let mut t = total.lock().unwrap();
                        t.4 += solver.nodes;
                        t.5 = t.5.max(solver.peak);
                    });
                }
            });
            let t = total.into_inner().unwrap();
            let secs = started.elapsed().as_secs_f64();
            println!(
                "hand {hand} max {max}: deals {count} won {} unwinnable {} undecided {} | settled by width {:?} | {:.1}s {:.1} deals/s {:.2}M nodes/s peak layer {}",
                t.1, t.2, t.3.len(), t.0, secs, count as f64 / secs, t.4 as f64 / secs / 1e6, t.5
            );
            if !t.3.is_empty() {
                println!("first undecided: {:?}", &t.3[..t.3.len().min(10)]);
            }
        }
        // The solver against a full search with no pruning at all. Small decks or tiny hands only.
        "compare" => {
            let mut solver = make();
            let (mut won, mut lost) = (0, 0);
            for s in first..first + count {
                let truth = brute_force(&deal(s, max), hand, max);
                let (r, _) = decide(&mut solver, s, hand, max, &widths, cap);
                if r.status != if truth { Status::Won } else { Status::Unwinnable } {
                    fail(&format!("seed {s}: full search says {}, solver {:?}", if truth { "won" } else { "unwinnable" }, r.status));
                }
                if truth { won += 1 } else { lost += 1 }
            }
            println!("hand {hand} max {max}: agree on {won} won, {lost} unwinnable");
        }
        // The dataset: one file per shard, written whole and renamed into place, so a stopped run goes on where it was.
        "run" => {
            let out: PathBuf = args.0.get("out").map(PathBuf::from).unwrap_or_else(|| fail("--out is needed"));
            let shard: u32 = args.get("shard", 10_000);
            std::fs::create_dir_all(&out).unwrap_or_else(|e| fail(&e.to_string()));
            let shards = count.div_ceil(shard);
            let next = AtomicU64::new(0);
            let started = Instant::now();
            std::thread::scope(|scope| {
                for _ in 0..threads {
                    scope.spawn(|| {
                        let mut solver = make();
                        loop {
                            let k = next.fetch_add(1, Ordering::Relaxed) as u32;
                            if k >= shards {
                                break;
                            }
                            let from = first + k * shard;
                            let size = shard.min(count - k * shard);
                            let header = Header { max_card: max, hand: hand as u8, first_seed: from, count: size };
                            let path = out.join(format!("h{hand}-m{max}-{from}.upnd"));
                            if let Ok((h, _)) = format::read(&path) {
                                if h == header {
                                    continue;
                                }
                                fail(&format!("{} holds other deals; move it away first", path.display()));
                            } else if path.exists() {
                                fail(&format!("{} cannot be read; move it away first", path.display()));
                            }
                            let records: Vec<Record> = (from..from + size).map(|s| decide(&mut solver, s, hand, max, &widths, cap).0).collect();
                            let won = records.iter().filter(|r| r.status == Status::Won).count();
                            let lost = records.iter().filter(|r| r.status == Status::Unwinnable).count();
                            format::write(&path, &header, &records).unwrap_or_else(|e| fail(&e.to_string()));
                            println!("{} won {won} unwinnable {lost} undecided {} at {:.0}s", path.display(), size as usize - won - lost, started.elapsed().as_secs_f64());
                        }
                    });
                }
            });
        }
        // Replays every line in the given files by the rules, apart from the search code.
        "check" => {
            let (mut won, mut lost, mut open) = (0u64, 0u64, 0u64);
            for f in &files {
                let (h, records) = format::read(f).unwrap_or_else(|e| fail(&format!("{}: {e}", f.display())));
                for r in &records {
                    match r.status {
                        Status::Won => {
                            if let Err(e) = format::replay(&deal(r.seed, h.max_card), h.hand as usize, h.max_card, &r.line) {
                                fail(&format!("{} seed {}: {e}", f.display(), r.seed));
                            }
                            won += 1
                        }
                        Status::Unwinnable => lost += 1,
                        Status::Undecided => open += 1,
                    }
                }
            }
            println!("files {} won and replayed {won} unwinnable {lost} undecided {open}", files.len());
        }
        _ => fail("commands: deck, sample, compare, run, check (see README.md)"),
    }
}
