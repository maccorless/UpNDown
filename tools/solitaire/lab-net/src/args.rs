// Command-line settings shared by the test programs.
fn arg<T: std::str::FromStr>(name: &str, default: T) -> T {
    let a: Vec<String> = std::env::args().collect();
    a.iter().position(|x| x == &format!("--{name}")).and_then(|i| a.get(i + 1)).and_then(|v| v.parse().ok()).unwrap_or(default)
}
/// "plays,near,draws,replies,gap,sure,further,close"
fn level(name: &str) -> Level {
    let s = arg(name, String::new()); if s.is_empty() { return OFF; } let v: Vec<f32> = s.split(',').map(|x| x.parse().unwrap()).collect();
    Level { plays: v[0] as usize, near: v[1], draws: v[2] as usize, replies: v[3] as usize, gap: v[4], sure: v[5], further: v.get(6).map_or(2, |x| *x as usize), close: v.get(7).copied().unwrap_or(0.8) }
}
fn look() -> Look { Look { keep: arg("keep", 3), gap: arg("gap", 0.3), step: arg("step", 20), width: arg("width", 6), near: arg("near", 0.0), leaf: arg("leaf", 99), levels: [level("two"), level("three"), level("four")] } }
