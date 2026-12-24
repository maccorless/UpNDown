//! Deals, bit for bit those of packages/engine/src/simulate.ts:
//! shuffleWith(buildDeck(settings), seededRandom(seed)).

pub const LOW: u8 = 2;

/// mulberry32, as `seededRandom`. The engine divides by 2^32; here the integer is kept.
struct Rng(u32);
impl Rng {
    fn next(&mut self) -> u32 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        t ^ (t >> 14)
    }
}

/// Card values in draw order: the first `hand` are the opening hand, the rest the draw pile, front first.
pub fn deal(seed: u32, max_card: u8) -> Vec<u8> {
    let mut deck: Vec<u8> = (LOW..=max_card).collect();
    let mut rng = Rng(seed);
    for i in (1..deck.len()).rev() {
        // floor(u / 2^32 * (i + 1)): the product has at most 39 bits, so the engine's double arithmetic is exact
        // and equals this integer form.
        let j = ((rng.next() as u64 * (i as u64 + 1)) >> 32) as usize;
        deck.swap(i, j);
    }
    deck
}
