//! The dataset format (see README.md). Little endian.
//! Header, 16 bytes: "UPND", version 1, max card, hand size, moves per deal N, first seed u32, deal count u32.
//! Then `count` records of 5 + N bytes: seed u32, status (0 undecided, 1 won, 2 unwinnable), N move bytes.
//! Move byte = 4 * slot + pile; slot is the card's place in the hand sorted by value, from 0. All zero unless won.

use crate::deal::deal;
use crate::search::Play;
use std::io;
use std::path::Path;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Status {
    Undecided = 0,
    Won = 1,
    Unwinnable = 2,
}

#[derive(PartialEq, Eq, Debug)]
pub struct Header {
    pub max_card: u8,
    pub hand: u8,
    pub first_seed: u32,
    pub count: u32,
}

pub struct Record {
    pub seed: u32,
    pub status: Status,
    pub line: Vec<Play>,
}

/// Turns the line into move bytes, or back, by playing it out.
fn walk(deck: &[u8], hand: usize, mut step: impl FnMut(usize, &[u8]) -> Result<usize, String>) -> Result<(), String> {
    let mut held: Vec<u8> = deck[..hand.min(deck.len())].to_vec();
    held.sort_unstable();
    for n in 0..deck.len() {
        let slot = step(n, &held)?;
        if slot >= held.len() {
            return Err(format!("move {n}: no such card in hand"));
        }
        held.remove(slot);
        if let Some(&c) = deck.get(n + hand) {
            let at = held.partition_point(|&x| x < c);
            held.insert(at, c);
        }
    }
    Ok(())
}

pub fn write(path: &Path, h: &Header, records: &[Record]) -> io::Result<()> {
    let n = (h.max_card - 1) as usize;
    let mut out = Vec::with_capacity(16 + records.len() * (5 + n));
    out.extend_from_slice(b"UPND");
    out.extend_from_slice(&[1, h.max_card, h.hand, n as u8]);
    out.extend_from_slice(&h.first_seed.to_le_bytes());
    out.extend_from_slice(&h.count.to_le_bytes());
    for r in records {
        out.extend_from_slice(&r.seed.to_le_bytes());
        out.push(r.status as u8);
        let from = out.len();
        if r.status == Status::Won {
            let deck = deal(r.seed, h.max_card);
            // Every line is replayed by the rules before it is written.
            replay(&deck, h.hand as usize, h.max_card, &r.line).map_err(|e| io::Error::other(format!("seed {}: {e}", r.seed)))?;
            walk(&deck, h.hand as usize, |i, held| {
                let slot = held.iter().position(|&c| c == r.line[i].card).ok_or("card not in hand")?;
                out.push((slot * 4) as u8 + r.line[i].pile);
                Ok(slot)
            })
            .map_err(io::Error::other)?;
        }
        out.resize(from + n, 0);
    }
    let tmp = path.with_extension("part");
    std::fs::write(&tmp, &out)?;
    std::fs::File::open(&tmp)?.sync_all()?;
    std::fs::rename(tmp, path)
}

pub fn read(path: &Path) -> io::Result<(Header, Vec<Record>)> {
    let b = std::fs::read(path)?;
    let bad = |m: &str| io::Error::other(m.to_string());
    if b.len() < 16 || &b[..4] != b"UPND" || b[4] != 1 {
        return Err(bad("not a version 1 file"));
    }
    let u32_at = |i: usize| u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
    let h = Header { max_card: b[5], hand: b[6], first_seed: u32_at(8), count: u32_at(12) };
    let n = b[7] as usize;
    if n + 1 != h.max_card as usize || b.len() != 16 + h.count as usize * (5 + n) {
        return Err(bad("wrong size"));
    }
    let mut records = Vec::with_capacity(h.count as usize);
    for i in 0..h.count as usize {
        let at = 16 + i * (5 + n);
        let seed = u32_at(at);
        if seed != h.first_seed + i as u32 {
            return Err(bad("seed out of order"));
        }
        let status = match b[at + 4] {
            0 => Status::Undecided,
            1 => Status::Won,
            2 => Status::Unwinnable,
            _ => return Err(bad("unknown status")),
        };
        let mut line = Vec::new();
        if status == Status::Won {
            let moves = &b[at + 5..at + 5 + n];
            walk(&deal(seed, h.max_card), h.hand as usize, |i, held| {
                let slot = (moves[i] >> 2) as usize;
                line.push(Play { card: *held.get(slot).ok_or("no such card in hand")?, pile: moves[i] & 3 });
                Ok(slot)
            })
            .map_err(io::Error::other)?;
        }
        records.push(Record { seed, status, line });
    }
    Ok((h, records))
}

/// The rules, written out plainly and apart from the search.
pub fn replay(deck: &[u8], hand: usize, max_card: u8, line: &[Play]) -> Result<(), String> {
    if line.len() != deck.len() {
        return Err(format!("{} moves for {} cards", line.len(), deck.len()));
    }
    let mut draw = deck.iter().copied();
    let mut held: Vec<u8> = draw.by_ref().take(hand).collect();
    let mut tops = [1, 1, max_card + 1, max_card + 1];
    for (n, m) in line.iter().enumerate() {
        let at = held.iter().position(|&c| c == m.card).ok_or(format!("move {n}: {} is not in hand", m.card))?;
        let top = *tops.get(m.pile as usize).ok_or("no such pile")?;
        let ok = if m.pile < 2 { m.card > top || m.card + 10 == top } else { m.card < top || m.card == top + 10 };
        if !ok {
            return Err(format!("move {n}: {} cannot go on {top}", m.card));
        }
        held.swap_remove(at);
        held.extend(draw.next());
        tops[m.pile as usize] = m.card;
    }
    Ok(())
}
