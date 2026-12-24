# Solitaire solver (draw order known)

Solves deals of UpNDown solitaire with the whole draw order known ("thoughtful" play). It says how often a deal *can* be
won, not how often a player who cannot see the draw pile will win. A standalone Rust crate with no dependencies.

Rules, as `packages/engine/src`: cards 2 to M (99 as standard), one hand of h (7) refilled by one from the front of the draw
pile after each play. Two piles go up from 1, two go down from M + 1. A card goes on an up pile if it is higher than the top
or exactly 10 lower; on a down pile if lower or exactly 10 higher. All cards played wins. No wild cards.

## Commands

```sh
cd tools/solitaire/solver && cargo build --release
target/release/solitaire-solver sample --hand 7 --max 99 --count 1000            # counts and speed only
target/release/solitaire-solver run --count 1000000 --shard 10000 --out ../data/standard-h7-m99
target/release/solitaire-solver check ../data/standard-h7-m99/*.upnd             # replay every line
target/release/solitaire-solver compare --hand 2 --max 50 --count 300            # against a search with no pruning
python3 check.py ../data/standard-h7-m99/*.upnd                                  # independent reader and checker
python3 check.py --show 1000000003 ../data/standard-h7-m99/h7-m99-1000000000.upnd
sh variants.sh target/release/solitaire-solver ../data/variants                  # the winnability table
```

From the repository root, against the project's own engine: `npx tsx tools/solitaire/solver/verify.ts decks 500`,
`... oracle 150`, `... replay 100 <files>`.

`run` writes each shard whole and renames it into place; run the same command again to go on after a stop. Options:
`--first` (default 1,000,000,000: deal i has seed 1,000,000,000 + i), `--threads` (2), `--widths` (the passes to try, in
order), `--cap` (most positions made for one layer, for memory).

## Files

Little endian. Header, 16 bytes: `UPND`, version 1, M, h, N = M - 1 (moves a deal), first seed (u32), number of deals (u32).
Then one record of 5 + N bytes a deal: seed (u32), result (0 undecided, 1 won, 2 proven unwinnable), N move bytes (all 0
unless won). Move byte = 4 x slot + pile: slot is the card's place, from 0, in the hand sorted from low to high at that
moment; piles 0 and 1 go up, 2 and 3 go down. The deck is not stored; it comes from the seed:

- `deck = [2..M]`; for i from N - 1 down to 1: `j = floor(random() * (i + 1))`, swap `deck[i]`, `deck[j]`
- `random()` is mulberry32 from the seed, divided by 2^32 (`seededRandom` in the engine; `deal` in `check.py`)
- the first h cards are the hand, the rest the draw pile, front first

## How it searches

Layer n holds the positions after n plays: the set R of cards not yet played and the four tops. However the first n plays
went, exactly the first min(n + h, N) cards have been drawn, so within a layer R fixes the hand. Each layer is expanded into
the next. If a layer has more than `width` positions, only the best by a heuristic are kept and the pass is marked cut.

- Reaching layer N is a win; the line is read back, and replayed by separate code before it is written.
- An empty layer in a pass that was **never cut** proves the deal unwinnable. An empty layer in a cut pass proves nothing, and
  the next width is tried. If the last width is cut too, the deal is recorded as undecided.

The heuristic only picks what a cut pass keeps, so it cannot make an answer wrong. The pruning rules can, so each needs a proof.

**Simulation.** Write P(t) for the cards of R that can go on a pile with top t. Say position x is at least as good as y when
they have the same R and draw count and the piles can be paired, up with up and down with down, so that P(y's pile) is a subset
of P(x's pile) for each pair. Then x wins if y does: whatever y plays, x plays the same card on the paired pile, after which those
two tops are equal and the others keep the relation, because R only shrinks.

1. **Dead card.** Take every top the up piles could ever show, counting no card as used up: all of R above the lower top, then
   any card of R ten below a top so reached, then all of R above that, and so on; the same for the down piles. Real play reaches
   no more than this. A card of R in neither set can never be played, so the position is lost.
2. **Dominance.** Of two positions in a layer with the same R, one at least as good as the other makes the other unnecessary.
3. **Free play.** Let v be a card in hand with v - 10 and v + 10 both out of R. If no pile other than p shows a top that would make
   v a jump of ten there, and playing v on p loses nothing (P(top) without v is a subset of P(v)), then only that play is
   searched. *Proof.* Take a winning line. Play v on p first, then follow the line, leaving v out when it comes. Every other card
   is played no earlier than before, so it has been drawn. Until the line plays v, p is at least as good as in the line. When the
   line puts v on some pile with top x, ours still shows x. If v went on in the pile's direction, P(v) is a subset of P(x): the
   cards beyond v are beyond x too, and v's own jump card is not in R. If v was a jump of ten, x is v + 10 or v - 10; that card is
   not in R, so x was showing from the start, which by assumption was on p itself, and there the two positions are then the same.
4. **No passing over a loose card.** A loose card b is a card in hand with b - 10 and b + 10 out of R and no top showing that would
   make it a jump of ten. A play that puts c on a pile in its direction, with b between the top and c, is not searched. *Proof.* If a
   line starting with c wins, so does b, then c on the same pile, then the rest without b, by the argument for rule 3. The play of
   b is itself dropped only for a loose card nearer the top, so one such play always remains.

Rules 1, 3 and 4 drop only what is lost or has a kept equal, and rule 2 keeps something at least as good, so if a layer has a
winnable position the next one does too.

**Hand size.** A line is legal for hand h when the card played n-th is among the first n + h - 1 cards, whatever the piles do. So a
line that wins with h wins with h + 1, and a deal unwinnable with h is unwinnable with every smaller hand.
