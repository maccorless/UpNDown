#[derive(Clone)]
pub struct Rng(pub u64);
impl Rng {
    pub fn new(seed: u64) -> Self { Rng(seed ^ 0x9e37_79b9_7f4a_7c15) }
    #[inline]
    pub fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }
    #[inline]
    pub fn below(&mut self, n: usize) -> usize { (((self.next() >> 32) * n as u64) >> 32) as usize }
    #[inline]
    pub fn unit(&mut self) -> f32 { (self.next() >> 40) as f32 / (1u64 << 24) as f32 }
}
/// The engine's own seeded source and shuffle (packages/engine/src/simulate.ts), so a seed means the same deal in both.
pub struct EngineRng(u32);
impl EngineRng {
    pub fn new(seed: u32) -> Self { EngineRng(seed) }
    pub fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) as f64 / 4294967296.0
    }
}
pub fn engine_deck(seed: u32) -> [u8; 98] {
    let mut r = EngineRng::new(seed);
    let mut d = [0u8; 98];
    for i in 0..98 { d[i] = i as u8 + 2; }
    for i in (1..98).rev() { let j = (r.next() * (i + 1) as f64).floor() as usize; d.swap(i, j); }
    d
}
pub fn random_deck(r: &mut Rng) -> [u8; 98] {
    let mut d = [0u8; 98];
    for i in 0..98 { d[i] = i as u8 + 2; }
    for i in (1..98).rev() { let j = r.below(i + 1); d.swap(i, j); }
    d
}

/// A shuffled deck face down. HARD RULE (Ken, 22-Dec-2026): no player, search or training step may use anything a person at the
/// table could not know. The order is private to this type; the only thing anyone can do with a deal is turn over the next card.
pub struct Deal { cards: [u8; 98], at: usize }
impl Deal {
    pub fn new(cards: [u8; 98]) -> Self { Deal { cards, at: 0 } }
    /// Turns over the next card, or None when the pile is empty.
    pub fn next(&mut self) -> Option<u8> { let c = self.cards.get(self.at).copied(); self.at += c.is_some() as usize; c }
}
