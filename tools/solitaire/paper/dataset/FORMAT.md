# Format of the .upnd files

Each file in `data/` is one `.upnd` file compressed with xz. The name gives the deck, the hand, the first seed and the number of
deals: `m99-h7-1000000000-100000.upnd.xz` holds cards 2 to 99, hand 7, seeds 1,000,000,000 to 1,000,099,999. All numbers are
little endian.

Header, 16 bytes:

| Offset | Size | Content |
|---|---|---|
| 0 | 4 | the letters `UPND` |
| 4 | 1 | format version, 1 |
| 5 | 1 | M, the highest card; the deck is 2 to M |
| 6 | 1 | h, the hand size |
| 7 | 1 | N = M - 1, the number of cards and so of moves in a line |
| 8 | 4 | first seed |
| 12 | 4 | number of deals |

Then one record of 5 + N bytes for each deal, seeds in order:

| Offset | Size | Content |
|---|---|---|
| 0 | 4 | seed |
| 4 | 1 | result: 0 undecided, 1 won, 2 proven unwinnable |
| 5 | N | the line, one byte a move; all zero unless the result is 1 |

**Move byte** = 4 x slot + pile. Slot is the place, from 0, of the card in the hand sorted from low to high at that moment.
Piles 0 and 1 go up, piles 2 and 3 go down. After each move the next card of the draw pile joins the hand, while there is one.

**The deck** is not stored. It follows from the seed:

1. Start with the cards 2, 3, ..., M in order, in places 0 to N - 1.
2. For i = N - 1 down to 1: j = floor(r x (i + 1) / 2^32), where r is the next output of the generator; swap places i and j.
3. The first h cards are the opening hand. The rest are the draw pile, first card first.

**The generator** is mulberry32, on unsigned 32-bit numbers with overflow dropped. The state starts as the seed. Each output:

```
state = state + 0x6D2B79F5
x = (state ^ (state >> 15)) * (state | 1)
x = x ^ (x + (x ^ (x >> 7)) * (x | 61))
output x ^ (x >> 14)
```

Check: seed 1,000,000,000 with M = 99 begins 27, 89, 52, 99, 84, 24, 40, 94, 16, 15.
