pub const GONE: u8 = 0;
pub const HAND: u8 = 1;
pub const UNSEEN: u8 = 2;
/// The hand the first networks were made for, and the largest there is room for.
pub const USUAL: usize = 7;
pub const MOST: usize = 8;

/// What the player knows. Tops 0,1 climb (start 1); tops 2,3 fall (start 100). `up[c]` is where card c is (gone, in hand or
/// unseen); `down` is the same seen in a mirror (card c at 101-c), so a falling pile is a climbing one to the network.
#[derive(Clone)]
pub struct Pos {
    pub top: [u8; 4],
    pub up: [u8; 112],
    pub down: [u8; 112],
    pub hand: [u8; MOST],
    pub nh: usize,
    pub unseen: usize,
}
impl Pos {
    pub fn new() -> Self {
        let mut p = Pos { top: [1, 1, 100, 100], up: [0; 112], down: [0; 112], hand: [0; MOST], nh: 0, unseen: 98 };
        for c in 2..100 { p.up[c] = UNSEEN; p.down[101 - c] = UNSEEN; }
        p
    }
    #[inline] pub fn set(&mut self, c: u8, s: u8) { self.up[c as usize] = s; self.down[101 - c as usize] = s; }
    #[inline] pub fn draw(&mut self, c: u8) { self.set(c, HAND); self.hand[self.nh] = c; self.nh += 1; self.unseen -= 1; }
    #[inline] pub fn play(&mut self, i: usize, pile: usize) {
        let c = self.hand[i];
        self.nh -= 1; self.hand[i] = self.hand[self.nh];
        self.set(c, GONE); self.top[pile] = c;
    }
    #[inline] pub fn legal(&self, c: u8, pile: usize) -> bool { legal(c, self.top[pile], pile) }
    /// The start of a game: `hand` cards turned over.
    pub fn deal(deal: &mut crate::rng::Deal, hand: usize) -> Self { assert!((1..=MOST).contains(&hand), "a hand of {hand}"); let mut p = Pos::new(); for _ in 0..hand { p.draw(deal.next().unwrap()); } p }
    pub fn left(&self) -> usize { self.nh + self.unseen }
    /// Distinct plays: two piles of a kind with one top are the same play.
    pub fn moves(&self, out: &mut Vec<(usize, usize)>) {
        out.clear();
        for i in 0..self.nh { for p in 0..4 {
            if (p == 1 && self.top[0] == self.top[1]) || (p == 3 && self.top[2] == self.top[3]) { continue; }
            if self.legal(self.hand[i], p) { out.push((i, p)); }
        } }
    }
    pub fn view(&self, down: bool) -> &[u8; 112] { if down { &self.down } else { &self.up } }
}
#[inline]
pub fn legal(c: u8, t: u8, pile: usize) -> bool { if pile < 2 { c > t || c + 10 == t } else { c < t || c == t + 10 } }
/// A pile's top as the network sees it: falling piles are mirrored.
#[inline]
pub fn seen_top(t: u8, pile: usize) -> usize { if pile < 2 { t as usize } else { 101 - t as usize } }
