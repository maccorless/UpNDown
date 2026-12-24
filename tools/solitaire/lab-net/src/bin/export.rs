//! Writes a network in the small form the game loads (packages/engine/src/solo-brain.ts): the rows as signed bytes.
use brain::net::*;
use std::io::Write;
fn main() {
    let a: Vec<String> = std::env::args().collect(); let p = Net::load(&a[1]).play();
    let wide = a.get(3).map(|x| x == "16").unwrap_or(false); let lim = if wide { 32767f32 } else { 127.0 };
    let mut used = vec![false; ROWS]; for t in 1..100 { for r in 0..PER_TOP { used[t * PER_TOP + r] = true; } }
    let mut scale = [0f32; D];
    // The scale covers all but the most extreme numbers; those few are clipped.
    for i in 0..D { let mut v: Vec<f32> = (0..ROWS).filter(|r| used[*r]).map(|r| p.rows[r * D + i].abs()).collect(); v.sort_by(|a, b| a.total_cmp(b)); scale[i] = (v[(v.len() as f64 * 0.99995) as usize] * if wide { 1.5 } else { 1.0 } / lim).max(1e-9); }
    let mut f = std::io::BufWriter::new(std::fs::File::create(&a[2]).unwrap());
    for x in [0x3142_5355u32, D as u32, H1 as u32, H2 as u32, (HEADS + if NB > 1 { 256 * NB } else { 0 }) as u32] { f.write_all(&x.to_le_bytes()).unwrap(); }
    for x in scale { f.write_all(&x.to_le_bytes()).unwrap(); }
    for v in p.dense.iter().flat_map(|d| d.parts()) { for x in v.iter() { f.write_all(&x.to_le_bytes()).unwrap(); } }
    let mut clipped = 0usize;
    for r in 0..ROWS { for i in 0..D { let q = if used[r] { p.rows[r * D + i] / scale[i] } else { 0.0 }; if q.abs() > lim + 0.5 { clipped += 1; } let q = q.round().clamp(-lim, lim); if wide { f.write_all(&(q as i16).to_le_bytes()).unwrap(); } else { f.write_all(&[(q as i8) as u8]).unwrap(); } } }
    println!("{} written, {clipped} numbers clipped", a[2]);
}
